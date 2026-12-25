//! A team's credit is a wallet like any other; what a member spends from it is held to two monthly limits.
use sqlx::PgPool;
use tara_db::StatusCode;
use tara_wallet::{TEAM_SPENT_SQL, balance, grant, hold_as, refund, settle};
use uuid::Uuid;

async fn account(db: &PgPool) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO core.account (id) VALUES ($1)").bind(id).execute(db).await.unwrap();
    id
}

/// A team holding `credit`, with these members and their limits, each also holding 1,000 of their own.
async fn team(db: &PgPool, credit: i64, limit: Option<i64>, members: &[Option<i64>]) -> (Uuid, Vec<Uuid>) {
    let team = account(db).await;
    let mut people = Vec::new();
    for (n, own) in members.iter().enumerate() {
        let person = account(db).await;
        grant(db, person, 1_000, "own", "test").await.unwrap();
        if n == 0 {
            sqlx::query("INSERT INTO core.team (id, name, colour, created_by, monthly_limit) VALUES ($1, 'T', 'red', $2, $3)")
                .bind(team)
                .bind(person)
                .bind(limit)
                .execute(db)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO core.team_member (team_id, account_id, role, monthly_limit) VALUES ($1, $2, $3, $4)")
            .bind(team)
            .bind(person)
            .bind(if n == 0 { "owner" } else { "member" })
            .bind(*own)
            .execute(db)
            .await
            .unwrap();
        people.push(person);
    }
    if credit > 0 {
        grant(db, team, credit, "g", "test").await.unwrap();
    }
    (team, people)
}

async fn paid(db: &PgPool, account: Uuid) -> i64 {
    balance(db, account).await.unwrap().paid
}

async fn spent(db: &PgPool, team: Uuid, who: Uuid) -> (i64, i64) {
    sqlx::query_as(TEAM_SPENT_SQL).bind(team).bind(who).fetch_one(db).await.unwrap()
}

/// `count` holds of 100 at once by each person; how many of each went through.
async fn rush(db: &PgPool, team: Uuid, people: &[Uuid], count: usize) -> Vec<usize> {
    let mut all = Vec::new();
    for (who, &person) in people.iter().enumerate() {
        for n in 0..count {
            let db = db.clone();
            all.push((
                who,
                tokio::spawn(async move { hold_as(&db, team, Some(person), &format!("{person}-{n}"), "ai", 100, true, None).await }),
            ));
        }
    }
    let mut done = vec![0; people.len()];
    for (who, task) in all {
        match task.await.unwrap() {
            Ok(_) => done[who] += 1,
            Err(error) => assert_eq!(error.0, StatusCode::PAYMENT_REQUIRED),
        }
    }
    done
}

#[tokio::test]
async fn each_member_is_held_to_their_own_limit_under_parallel_spends() {
    let Some(db) = tara_db::testing::fresh_pool_of(8).await else { return };
    let (team, people) = team(&db, 10_000, None, &[Some(300), Some(0), None]).await;
    assert_eq!(rush(&db, team, &people, 12).await, [3, 0, 12]);
    assert_eq!(spent(&db, team, people[0]).await, (1_500, 300));
    assert_eq!(paid(&db, team).await, 8_500);
    for person in people {
        assert_eq!(paid(&db, person).await, 1_000);
    }
}

#[tokio::test]
async fn the_team_limit_and_balance_hold_under_parallel_spends() {
    let Some(db) = tara_db::testing::fresh_pool_of(8).await else { return };
    let (limited, people) = team(&db, 10_000, Some(700), &[None, None]).await;
    assert_eq!(rush(&db, limited, &people, 10).await.iter().sum::<usize>(), 7);
    assert_eq!(spent(&db, limited, people[0]).await.0, 700);

    // Out of credit: the member's own is never touched.
    let (poor, people) = team(&db, 250, None, &[None, None]).await;
    assert_eq!(rush(&db, poor, &people, 5).await.iter().sum::<usize>(), 2);
    assert_eq!(paid(&db, poor).await, 50);
    for person in people {
        assert_eq!(paid(&db, person).await, 1_000);
    }
    let (empty, people) = team(&db, 0, None, &[None]).await;
    let error = hold_as(&db, empty, Some(people[0]), "x", "ai", 1, true, None).await.unwrap_err();
    assert_eq!((error.0, paid(&db, people[0]).await), (StatusCode::PAYMENT_REQUIRED, 1_000));
}

#[tokio::test]
async fn what_comes_back_frees_room_under_the_limit() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let (team, people) = team(&db, 1_000, None, &[Some(100)]).await;
    let who = people[0];
    let hold = async |key: &str| hold_as(&db, team, Some(who), key, "ai", 100, false, None).await;
    let first = hold("a").await.unwrap();
    assert!(hold("b").await.is_err());
    refund(&db, first).await.unwrap();
    let second = hold("c").await.unwrap();
    settle(&db, second, 40).await.unwrap();
    assert_eq!(spent(&db, team, who).await, (40, 40));
    assert!(hold("d").await.is_err());
    // Last month does not count.
    sqlx::query("UPDATE core.operation SET created_at = created_at - interval '40 days' WHERE account_id = $1")
        .bind(team)
        .execute(&db)
        .await
        .unwrap();
    hold("e").await.unwrap();
}

#[tokio::test]
async fn only_someone_in_an_open_team_spends_its_credit() {
    let Some(db) = tara_db::testing::fresh_pool().await else { return };
    let (team, people) = team(&db, 1_000, None, &[None, None]).await;
    let outsider = account(&db).await;
    let refused = async |who: Uuid, key: &str| hold_as(&db, team, Some(who), key, "ai", 1, false, None).await.unwrap_err().0;
    assert_eq!(refused(outsider, "a").await, StatusCode::FORBIDDEN);
    sqlx::query("UPDATE core.team_member SET removed_at = now() WHERE account_id = $1")
        .bind(people[1])
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(refused(people[1], "b").await, StatusCode::FORBIDDEN);
    sqlx::query("UPDATE core.team SET closed_at = now()").execute(&db).await.unwrap();
    assert_eq!(refused(people[0], "c").await, StatusCode::FORBIDDEN);
    assert_eq!(paid(&db, team).await, 1_000);
}
