//! How a server is doing: the provider's graphs, and a look inside with fixed commands that change nothing.
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tara_db::{Result, bad};
use uuid::Uuid;

use crate::{Servers, upstream};

/// One line for each thing, `NAME=value`. Two readings of the processor half a second apart give its use now.
const PROBE: &str = r#"c() { awk '/^cpu /{i=$5+$6; t=0; for (n=2; n<=9; n++) t+=$n; print t, i}' /proc/stat; }
a=$(c); sleep 0.5; echo "CPU=$a $(c)"
echo "CPUS=$(nproc)"
echo "LOAD=$(cut -d' ' -f1-3 /proc/loadavg)"
echo "UP=$(cut -d. -f1 /proc/uptime)"
awk '/^MemTotal/{t=$2} /^MemAvailable/{a=$2} END{print "MEM=" t-a, t}' /proc/meminfo
df -Pk / | awk 'NR==2{print "DISK=" $3, $2}'
command -v docker >/dev/null 2>&1 && { echo "DOCKER=yes"; sudo -n docker ps -a --format 'BOX={{.Names}}|{{.Image}}|{{.State}}|{{.Status}}' 2>/dev/null | head -50; }
true"#;

fn read(out: &str) -> Value {
    let (mut live, mut boxes) = (json!({"docker": false}), Vec::new());
    for line in out.lines() {
        let Some((name, value)) = line.split_once('=') else { continue };
        let numbers: Vec<f64> = value.split_whitespace().filter_map(|one| one.parse().ok()).collect();
        match (name, numbers.as_slice()) {
            ("CPU", [total, idle, total_now, idle_now]) if total_now > total => {
                let busy = 1.0 - (idle_now - idle) / (total_now - total);
                live["cpuPercent"] = json!((busy.clamp(0.0, 1.0) * 1000.0).round() / 10.0);
            }
            ("CPUS", [count]) => live["cpus"] = json!(*count as u64),
            ("LOAD", [one, five, fifteen]) => live["load"] = json!([one, five, fifteen]),
            ("UP", [seconds]) => live["uptimeSeconds"] = json!(*seconds as u64),
            // Both come in KB.
            ("MEM", [used, total]) => live["memory"] = json!({"usedMb": (used / 1024.0).round(), "totalMb": (total / 1024.0).round()}),
            ("DISK", [used, total]) => live["disk"] = json!({"usedMb": (used / 1024.0).round(), "totalMb": (total / 1024.0).round()}),
            ("DOCKER", _) => live["docker"] = json!(true),
            ("BOX", _) => {
                let mut parts = value.splitn(4, '|').map(str::to_owned);
                let mut next = || parts.next().unwrap_or_default();
                boxes.push(json!({"name": next(), "image": next(), "state": next(), "status": next()}));
            }
            _ => {}
        }
    }
    live["containers"] = json!(boxes);
    live
}

fn container(name: &str) -> Result<&str> {
    let fine = (1..=128).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
    if fine { Ok(name) } else { Err(bad("That is not a container's name")) }
}

impl Servers {
    /// Processor, memory, disk and containers, now. Needs Tara to be let in.
    pub async fn live(&self, account: Uuid, id: Uuid) -> Result<Value> {
        let out = self.exec(account, id, PROBE, 20).await?;
        Ok(read(out["stdout"].as_str().unwrap_or_default()))
    }

    pub async fn logs(&self, account: Uuid, id: Uuid, name: &str, lines: u32) -> Result<Value> {
        let command = format!("sudo -n docker logs --tail {} {} 2>&1", lines.clamp(1, 500), container(name)?);
        let out = self.exec(account, id, &command, 20).await?;
        Ok(json!({"container": name, "log": out["stdout"], "ok": out["exitCode"] == 0}))
    }

    /// The provider's own graphs, which need no sign-in: processor, traffic, and whether its checks pass.
    pub async fn metrics(&self, account: Uuid, id: Uuid, hours: u32) -> Result<Value> {
        let (_, instance) = self.rented(account, id).await?;
        let aws = self.aws()?;
        let hours = u64::from(hours.clamp(1, 336));
        let period = if hours <= 24 { 300 } else { 3600 };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
        let instance = instance.as_str();
        let ask = |metric: &'static str, unit: &'static str, how: &'static str| async move {
            let body = json!({"instanceName": instance, "metricName": metric, "unit": unit, "statistics": [how],
                "period": period, "startTime": now - hours * 3600, "endTime": now});
            let found = aws.call(&self.client, "GetInstanceMetricData", &body).await.map_err(upstream)?;
            let key = how.to_lowercase();
            let mut points: Vec<(i64, f64)> = found["metricData"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|point| Some((point["timestamp"].as_f64()? as i64, point[&key].as_f64()?)))
                .collect();
            points.sort_by_key(|point| point.0);
            Ok::<_, tara_db::Error>(points)
        };
        let (cpu, inward, outward, failed) = tokio::try_join!(
            ask("CPUUtilization", "Percent", "Average"),
            ask("NetworkIn", "Bytes", "Sum"),
            ask("NetworkOut", "Bytes", "Sum"),
            ask("StatusCheckFailed", "Count", "Sum"),
        )?;
        let healthy = failed.last().map(|point| point.1 == 0.0);
        Ok(json!({"hours": hours, "periodSeconds": period, "cpuPercent": cpu, "networkInBytes": inward, "networkOutBytes": outward, "healthy": healthy}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_look_inside_is_read_line_by_line() {
        let live = read(
            "CPU=1000 800 1100 875\nCPUS=2\nLOAD=0.10 0.20 0.30\nUP=7200\nMEM=524288 1048576\nDISK=2097152 41943040\nDOCKER=yes\nBOX=web|nginx:1|running|Up 2 hours (healthy)\nnoise",
        );
        assert_eq!((live["cpuPercent"].as_f64(), live["cpus"].as_u64()), (Some(25.0), Some(2)));
        assert_eq!(
            (live["memory"]["usedMb"].as_f64(), live["disk"]["totalMb"].as_f64()),
            (Some(512.0), Some(40960.0))
        );
        assert_eq!(live["containers"][0]["status"], "Up 2 hours (healthy)");
        assert_eq!(read("")["containers"], json!([]));
    }

    #[test]
    fn a_containers_name_cannot_carry_a_command() {
        assert!(container("tara-web_1.x").is_ok());
        for bad in ["", "-f", "a;reboot", "a b", "$(id)", "a\nb"] {
            assert!(container(bad).is_err(), "{bad}");
        }
    }
}
