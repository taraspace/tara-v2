//! Data over a plan's monthly allowance, charged as the provider charges it: what comes in and goes out both use the
//! allowance, and once it is used up each GB sent out costs. A server whose owner cannot pay for it is stopped.
use serde_json::json;
use sqlx::Row;
use tara_db::{Error, Result, StatusCode};
use uuid::Uuid;

use crate::{CATALOG, Servers, missing, rules, upstream};

const GB: i64 = 1 << 30;

/// What was sent over the allowance since the last look, from the month's totals then and now.
fn extra(limit: i64, before: (i64, i64), now: (i64, i64)) -> i64 {
    (now.1 - before.1).min(now.0 + now.1 - limit).max(0)
}

/// The price of `bytes` over the allowance, rounded up.
fn price(bytes: i64) -> i64 {
    i64::try_from((i128::from(bytes) * i128::from(CATALOG.extra_gb_price) + i128::from(GB - 1)) / i128::from(GB)).unwrap_or(i64::MAX)
}

impl Servers {
    /// Reads the traffic of every server whose turn it is: each hour, or each round once half the allowance is used.
    pub(crate) async fn settle_traffic(&self) -> Result<()> {
        let rows = sqlx::query(
            "SELECT id, instance_name FROM core.server
             WHERE NOT own AND status IN ('active', 'suspended') AND (traffic_at IS NULL OR traffic_at < now() - interval '1 hour'
                OR (traffic_at < now() - interval '4 minutes' AND traffic_in + traffic_out >= coalesce(traffic_limit, 0) / 2))",
        )
        .fetch_all(&self.db)
        .await?;
        for row in rows {
            let id: Uuid = row.get("id");
            if let Err(error) = self.look_at_traffic(id, row.get("instance_name")).await {
                tracing::error!(server = %id, error = %error.1, "a server's traffic could not be read, so none is charged");
            }
        }
        Ok(())
    }

    /// Brings one server's traffic up to now and charges what is over. A month that ended is finished before the next
    /// begins, and not left while something in it is unpaid.
    pub(crate) async fn look_at_traffic(&self, id: Uuid, instance: &str) -> Result<()> {
        loop {
            let row = sqlx::query(
                "SELECT month::text AS month, extract(epoch FROM month::timestamp AT TIME ZONE 'UTC')::bigint AS begins,
                        extract(epoch FROM least(now(), (month + interval '1 month') AT TIME ZONE 'UTC'))::bigint AS ends,
                        month < date_trunc('month', now() AT TIME ZONE 'UTC')::date AS over
                 FROM core.server, LATERAL (SELECT coalesce(traffic_month, date_trunc('month', now() AT TIME ZONE 'UTC')::date) AS month) m
                 WHERE id = $1",
            )
            .bind(id)
            .fetch_optional(&self.db)
            .await?
            .ok_or_else(missing)?;
            let (begins, ends): (i64, i64) = (row.get("begins"), row.get("ends"));
            let month: String = row.get("month");
            let (inward, outward) = tokio::try_join!(self.sum(instance, "NetworkIn", begins, ends), self.sum(instance, "NetworkOut", begins, ends))?;
            self.count_traffic(id, &month, inward, outward).await?;
            if self.charge_traffic(id).await? > 0 || !row.get::<bool, _>("over") {
                return Ok(());
            }
            sqlx::query(
                "UPDATE core.server SET traffic_month = (traffic_month + interval '1 month')::date, traffic_in = 0, traffic_out = 0,
                        traffic_limit = NULL, traffic_extra = 0, traffic_charged = 0
                 WHERE id = $1 AND traffic_month = $2::text::date",
            )
            .bind(id)
            .bind(&month)
            .execute(&self.db)
            .await?;
        }
    }

    async fn sum(&self, instance: &str, metric: &str, begins: i64, ends: i64) -> Result<i64> {
        let body = json!({"instanceName": instance, "metricName": metric, "unit": "Bytes", "statistics": ["Sum"],
            "period": 3600, "startTime": begins, "endTime": ends.max(begins + 1)});
        let found = self.aws()?.call(&self.client, "GetInstanceMetricData", &body).await.map_err(upstream)?;
        let points = found["metricData"]
            .as_array()
            .ok_or_else(|| Error(StatusCode::BAD_GATEWAY, "The traffic came back empty".into()))?;
        Ok(points.iter().filter_map(|point| point["sum"].as_f64()).sum::<f64>() as i64)
    }

    async fn count_traffic(&self, id: Uuid, month: &str, inward: i64, outward: i64) -> Result<()> {
        let mut tx = self.db.begin().await?;
        // A server deleted this month still used some of the allowance of its plan: the provider does not give it anew.
        let row = sqlx::query(
            "SELECT plan, traffic_in, traffic_out, traffic_month IS NOT DISTINCT FROM $2::text::date OR traffic_month IS NULL AS same,
                    (SELECT coalesce(sum(traffic_in + traffic_out - traffic_extra), 0)::bigint FROM core.server gone
                     WHERE gone.account_id = server.account_id AND gone.plan = server.plan AND gone.status = 'deleted'
                       AND gone.traffic_month = $2::text::date) AS used_before
             FROM core.server server WHERE id = $1 FOR UPDATE OF server",
        )
        .bind(id)
        .bind(month)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(missing)?;
        // Another copy of the core has gone on to the next month.
        if !row.get::<bool, _>("same") {
            return Ok(());
        }
        let plan: String = row.get("plan");
        let gb = CATALOG.plans.iter().find(|each| each.id == plan).map_or(0, |each| each.transfer_gb);
        let limit = (gb * GB - row.get::<i64, _>("used_before")).max(0);
        let before = (row.get::<i64, _>("traffic_in"), row.get::<i64, _>("traffic_out"));
        let now = (inward.max(before.0), outward.max(before.1));
        sqlx::query(
            "UPDATE core.server SET traffic_month = $2::text::date, traffic_in = $3, traffic_out = $4, traffic_limit = $5,
                    traffic_extra = traffic_extra + $6, traffic_at = now() WHERE id = $1",
        )
        .bind(id)
        .bind(month)
        .bind(now.0)
        .bind(now.1)
        .bind(limit)
        .bind(extra(limit, before, now))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Takes what is owed for extra data, or as much of it as there is credit. What is left is returned, and stops the server.
    pub(crate) async fn charge_traffic(&self, id: Uuid) -> Result<i64> {
        let mut tx = self.db.begin().await?;
        let row = sqlx::query("SELECT account_id, traffic_month::text AS month, traffic_extra, traffic_charged FROM core.server WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(missing)?;
        let charged: i64 = row.get("traffic_charged");
        let due = price(row.get("traffic_extra")) - charged;
        if due <= 0 {
            return Ok(0);
        }
        let account: Uuid = row.get("account_id");
        let month: Option<String> = row.get("month");
        let amount = due.min(tara_wallet::balance(&self.db, account).await?.paid).max(0);
        let paid = if amount == 0 {
            0
        } else {
            let key = format!("server:{id}:traffic:{}:{}", month.unwrap_or_default(), charged + amount);
            match tara_wallet::charge_in(&mut tx, account, amount, &key, "server_traffic").await {
                Ok(_) => amount,
                // Spent on something else just now: the next round takes what there is then.
                Err(Error(StatusCode::PAYMENT_REQUIRED, _)) => 0,
                Err(error) => return Err(error),
            }
        };
        let owed = due - paid;
        sqlx::query(
            "UPDATE core.server SET traffic_charged = traffic_charged + $2,
                    suspended_at = CASE WHEN $3 AND status = 'active' THEN now() ELSE suspended_at END,
                    status = CASE WHEN $3 AND status = 'active' THEN 'suspended' ELSE status END
             WHERE id = $1",
        )
        .bind(id)
        .bind(paid)
        .bind(owed > 0)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        tracing::info!(server = %id, paid, owed, "server data over the allowance");
        Ok(owed)
    }

    /// How long the person's credit keeps all their servers on, in hours. Nothing without a server.
    pub async fn credit_hours(&self, account: Uuid) -> Result<Option<i64>> {
        let prices: i64 =
            sqlx::query_scalar("SELECT coalesce(sum(price), 0)::bigint FROM core.server WHERE account_id = $1 AND status IN ('provisioning', 'active')")
                .bind(account)
                .fetch_one(&self.db)
                .await?;
        if prices == 0 {
            return Ok(None);
        }
        Ok(Some(tara_wallet::balance(&self.db, account).await?.paid * rules::MONTH_HOURS / prices))
    }

    /// The Code projects of the person that run on their servers, to open from there.
    pub async fn sites(&self, account: Uuid) -> Result<Vec<serde_json::Value>> {
        let rows = sqlx::query(
            "SELECT project.id, project.name, project.server_id, project.server_url FROM core.code_project project
             JOIN core.server server ON server.id = project.server_id AND server.account_id = project.account_id AND server.status <> 'deleted'
             WHERE project.account_id = $1 AND project.server_url IS NOT NULL ORDER BY project.updated_at DESC",
        )
        .bind(account)
        .fetch_all(&self.db)
        .await?;
        Ok(rows
            .iter()
            .map(|row| {
                json!({"projectId": row.get::<Uuid, _>("id"), "name": row.get::<String, _>("name"),
                    "serverId": row.get::<Uuid, _>("server_id"), "url": row.get::<String, _>("server_url")})
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The provider's own example: 1,000 allowed, 900 used, 200 more sent is 100 over; what comes in after is free.
    #[test]
    fn only_what_is_sent_over_the_allowance_counts() {
        assert_eq!(extra(1000, (0, 0), (400, 500)), 0);
        assert_eq!(extra(1000, (400, 500), (400, 700)), 100);
        assert_eq!(extra(1000, (400, 700), (600, 700)), 0);
        assert_eq!(extra(1000, (600, 700), (600, 750)), 50);
    }

    #[test]
    fn extra_data_is_twice_the_providers_price() {
        let cost: f64 = CATALOG.extra_gb_aws_usd.parse().unwrap();
        assert_eq!(CATALOG.extra_gb_price, (cost * 2000.0).round() as i64);
        assert_eq!((price(0), price(1), price(GB), price(1000 * GB)), (0, 1, 240, 240_000));
    }
}
