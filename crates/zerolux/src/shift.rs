//! The Shift: what each person and agent did, as the kernel saw their sessions. A session's
//! state is kept once each time it changes, with the kernel run that saw it: nothing is
//! sampled, and nothing is said of a time no kernel ran, or of a session no kernel watched.

use std::{
    collections::{BTreeMap, HashMap},
    time::Duration,
};

use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, FromQueryResult, PaginatorTrait,
    QueryFilter, QueryOrder, Set, sea_query::Expr,
};
use serde::Serialize;
use serde_json::json;
use uuid::Uuid;

use crate::{
    entity::{actors, kernel_runs, session_states, sessions, tool_approvals},
    model::ChatIdentity,
    store::{Error, Result, Store, fetch_all, now_ms, sql},
};

/// How often a running kernel says it still runs: one that stops without saying so is taken
/// to have stopped when it last did.
pub const BEAT: Duration = Duration::from_secs(60);

/// What a lane shows, the most telling first: where an actor's sessions overlap, the lane
/// shows the first of their states. A session asks its person, works, failed or is at rest;
/// what nobody saw, or what a session did not say, is not observed.
const KINDS: [&str; 5] = ["asks", "working", "unobserved", "idle", "failed"];
const UNOBSERVED: usize = 2;
const IDLE: usize = 3;

/// A stretch of an actor's lane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Segment {
    /// `asks` for a person, `working`, `failed`, `idle`, or `unobserved`.
    pub kind: &'static str,
    pub from: i64,
    /// None while it still holds.
    pub to: Option<i64>,
    /// Why it failed, when it says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// Each person's and agent's lane over a time.
#[derive(Debug, Clone, Serialize)]
pub struct Shift {
    pub from: i64,
    pub to: i64,
    /// When it was read: nothing is said of later.
    pub now: i64,
    pub lanes: BTreeMap<String, Vec<Segment>>,
}

/// What a session is for its person, as the kernel holds it, with why it failed: as the
/// clients' own state of a session says it. Kept apart, a session at rest because it stopped,
/// and one that starts or does not say what it does.
fn state_of(
    session: &sessions::Model,
    asks: bool,
    failed_turn: bool,
) -> (&'static str, Option<String>) {
    let connected = session.status == "connected";
    if session.stopped_at.is_some() {
        ("stopped", None)
    } else if asks {
        ("asks", None)
    } else if connected && session.activity.as_deref() == Some("working") {
        ("working", None)
    } else if session.status == "attention" {
        ("failed", session.attention_reason.clone())
    } else if failed_turn {
        ("failed", None)
    } else if connected && session.activity.as_deref() == Some("idle") {
        ("idle", None)
    } else {
        ("unknown", None)
    }
}

/// A state a session entered, as read back, with when its session was archived.
#[derive(Debug, Clone, FromQueryResult)]
struct Seen {
    session_id: String,
    actor_id: String,
    at: i64,
    state: String,
    reason: Option<String>,
    run_id: String,
    archived_at: Option<i64>,
}

/// A stretch of one session's state, as a lane may show it.
#[derive(Debug, Clone)]
struct Stretch {
    kind: usize,
    start: i64,
    end: i64,
    reason: Option<String>,
}

/// Each of `actors`' lanes over `[from, until)`. `seen` holds each session's states in order,
/// from the one it was in at `from`; `runs` are the kernels' runs, `(id, start, end)`. A state
/// holds until the session's next one, or until the run that saw it ended: after that, until
/// the next one, nobody knows. A stopped session is at rest whichever kernel runs, until it is
/// archived. Where no kernel ran, nothing is known of anyone.
fn project(
    seen: &[Seen],
    runs: &[(String, i64, i64)],
    actors: &[String],
    from: i64,
    until: i64,
    now: i64,
) -> BTreeMap<String, Vec<Segment>> {
    let ends: HashMap<&str, i64> = runs
        .iter()
        .map(|(id, _, end)| (id.as_str(), *end))
        .collect();
    let mut stretches: HashMap<&str, Vec<Stretch>> = HashMap::new();
    for (i, state) in seen.iter().enumerate() {
        let next = seen
            .get(i + 1)
            .filter(|next| next.session_id == state.session_id)
            .map_or(until, |next| next.at);
        let lane = stretches.entry(state.actor_id.as_str()).or_default();
        let kind = match state.state.as_str() {
            "stopped" => {
                lane.push(Stretch {
                    kind: IDLE,
                    start: state.at,
                    end: state
                        .archived_at
                        .map_or(next, |archived| next.min(archived)),
                    reason: None,
                });
                continue;
            }
            "unknown" => UNOBSERVED,
            other => match KINDS.iter().position(|kind| *kind == other) {
                Some(kind) => kind,
                None => continue,
            },
        };
        let end = ends.get(state.run_id.as_str()).copied().unwrap_or(state.at);
        lane.push(Stretch {
            kind,
            start: state.at,
            end: next.min(end),
            reason: state.reason.clone(),
        });
        if end < next {
            lane.push(Stretch {
                kind: UNOBSERVED,
                start: end,
                end: next,
                reason: None,
            });
        }
    }
    // Where no run was, from the earliest the time asks.
    let mut observed: Vec<(i64, i64)> = runs.iter().map(|(_, start, end)| (*start, *end)).collect();
    observed.sort();
    let mut unobserved = Vec::new();
    let mut known = from;
    let gap = |start, end| Stretch {
        kind: UNOBSERVED,
        start,
        end,
        reason: None,
    };
    for (start, end) in observed {
        if start > known {
            unobserved.push(gap(known, start));
        }
        known = known.max(end);
    }
    unobserved.push(gap(known, until));
    actors
        .iter()
        .map(|actor| {
            let mut lane = stretches.remove(actor.as_str()).unwrap_or_default();
            lane.extend(unobserved.iter().cloned());
            (actor.clone(), sweep(lane, from, until, now))
        })
        .collect()
}

/// One lane out of stretches that may overlap: at each moment the most telling of them, the
/// latest begun among equals, within `[from, until)`.
fn sweep(stretches: Vec<Stretch>, from: i64, until: i64, now: i64) -> Vec<Segment> {
    let stretches: Vec<Stretch> = stretches
        .into_iter()
        .map(|stretch| Stretch {
            start: stretch.start.max(from),
            end: stretch.end.min(until),
            ..stretch
        })
        .filter(|stretch| stretch.start < stretch.end)
        .collect();
    let mut cuts: Vec<i64> = stretches
        .iter()
        .flat_map(|stretch| [stretch.start, stretch.end])
        .collect();
    cuts.sort_unstable();
    cuts.dedup();
    let mut lane: Vec<Segment> = Vec::new();
    for pair in cuts.windows(2) {
        let (at, next) = (pair[0], pair[1]);
        let Some(shown) = stretches
            .iter()
            .filter(|stretch| stretch.start <= at && next <= stretch.end)
            .min_by_key(|stretch| (stretch.kind, std::cmp::Reverse(stretch.start)))
        else {
            continue;
        };
        match lane.last_mut() {
            Some(last)
                if last.to == Some(at)
                    && last.kind == KINDS[shown.kind]
                    && last.reason == shown.reason =>
            {
                last.to = Some(next);
            }
            _ => lane.push(Segment {
                kind: KINDS[shown.kind],
                from: at,
                to: Some(next),
                reason: shown.reason.clone(),
            }),
        }
    }
    // What reaches now still holds.
    if until >= now
        && let Some(last) = lane.last_mut().filter(|last| last.to == Some(until))
    {
        last.to = None;
    }
    lane
}

impl Store {
    fn current_run(&self) -> Option<String> {
        self.run.lock().expect("kernel run").clone()
    }

    /// A kernel starts serving the workspace: what it sees from now is its run's.
    pub async fn start_run(&self) -> Result<()> {
        let now = now_ms();
        let id = Uuid::new_v4().to_string();
        let tx = self.write().await?;
        kernel_runs::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            id: Set(id.clone()),
            started_at: Set(now),
            seen_at: Set(now),
        }
        .insert(&tx)
        .await?;
        tx.commit().await?;
        *self.run.lock().expect("kernel run") = Some(id);
        Ok(())
    }

    /// The kernel still runs, or stops now.
    pub async fn beat(&self) -> Result<()> {
        let Some(run) = self.current_run() else {
            return Ok(());
        };
        let now = now_ms();
        let tx = self.write().await?;
        kernel_runs::Entity::update_many()
            .col_expr(kernel_runs::Column::SeenAt, Expr::value(now))
            .filter(kernel_runs::Column::WorkspaceId.eq(&self.workspace))
            .filter(kernel_runs::Column::Id.eq(run))
            .filter(kernel_runs::Column::SeenAt.lt(now))
            .exec(&tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Keeps the session's state when it is not the one a kernel last saw this run, and tells
    /// whoever reads the session. Inside the transaction that may have changed it.
    pub(crate) async fn observe_in<C: ConnectionTrait>(
        &self,
        db: &C,
        session_id: &str,
    ) -> Result<()> {
        let Some(run) = self.current_run() else {
            return Ok(());
        };
        let Some(session) = sessions::Entity::find_by_id(self.key(session_id))
            .one(db)
            .await?
        else {
            return Ok(());
        };
        let asks = tool_approvals::Entity::find()
            .filter(tool_approvals::Column::WorkspaceId.eq(&self.workspace))
            .filter(tool_approvals::Column::SessionId.eq(session_id))
            .filter(tool_approvals::Column::Status.eq("pending"))
            .count(db)
            .await?
            > 0;
        let (state, reason) = state_of(
            &session,
            asks,
            crate::native_output::failed_turn(session_id),
        );
        let actor = session.actor_id.unwrap_or(session.owner_id);
        let last = session_states::Entity::find()
            .filter(session_states::Column::WorkspaceId.eq(&self.workspace))
            .filter(session_states::Column::SessionId.eq(session_id))
            .order_by_desc(session_states::Column::At)
            .one(db)
            .await?;
        let kept = last.as_ref().is_some_and(|last| {
            // A stopped session stays at rest whichever kernel runs: only its stop is news.
            last.state == state
                && last.reason == reason
                && last.actor_id == actor
                && (last.run_id == run || state == "stopped")
        });
        if kept {
            return Ok(());
        }
        session_states::ActiveModel {
            workspace_id: Set(self.workspace.clone()),
            session_id: Set(session_id.to_owned()),
            at: Set(last.map_or(0, |last| last.at + 1).max(now_ms())),
            actor_id: Set(actor),
            state: Set(state.to_owned()),
            reason: Set(reason),
            run_id: Set(run),
        }
        .insert(db)
        .await?;
        let readers = self.session_audience_in(db, session_id).await?;
        self.event_in(
            db,
            "shift.changed",
            json!({"session_id": session_id}),
            readers,
        )
        .await
    }

    /// As a kernel starts: the sessions at rest that no kernel saw yet, at rest from now on.
    pub(crate) async fn observe_resting_in<C: ConnectionTrait>(&self, db: &C) -> Result<()> {
        if self.current_run().is_none() {
            return Ok(());
        }
        #[derive(FromQueryResult)]
        struct Resting {
            id: String,
        }
        let resting: Vec<Resting> = fetch_all(
            db,
            sql(
                db,
                "SELECT s.id FROM sessions s WHERE s.workspace_id=$1 AND s.stopped_at IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM session_states st
                WHERE st.workspace_id=s.workspace_id AND st.session_id=s.id)",
                [(&self.workspace).into()],
            ),
        )
        .await?;
        for Resting { id } in resting {
            self.observe_in(db, &id).await?;
        }
        Ok(())
    }

    /// `observe_in`, for a change the database does not hold, as a turn that failed.
    pub async fn observe(&self, session_id: &str) -> Result<()> {
        let tx = self.write().await?;
        self.observe_in(&tx, session_id).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Each person's and agent's lane over `[from, to)`, from the sessions `who` may read.
    pub async fn shift(&self, who: &ChatIdentity, from: i64, to: i64) -> Result<Shift> {
        if from >= to {
            return Err(Error::Invalid("A shift ends after it starts".into()));
        }
        let now = now_ms();
        let until = to.min(now);
        let tx = self.read().await?;
        self.identity_in(&tx, who).await?;
        let (filter, value) = match &who.session_id {
            Some(session) => ("s.id=$2 OR s.parent_session_id=$2", session.clone()),
            None => (
                "s.owner_id=$2 OR s.shared IS NOT NULL",
                who.actor()?.to_owned(),
            ),
        };
        let seen: Vec<Seen> = fetch_all(
            &tx,
            sql(
                &tx,
                format!(
                    "SELECT st.session_id,st.actor_id,st.at,st.state,st.reason,st.run_id,s.archived_at
                    FROM session_states st
                    JOIN sessions s ON s.workspace_id=st.workspace_id AND s.id=st.session_id
                    WHERE st.workspace_id=$1 AND ({filter}) AND st.at<$3
                    AND st.at>=COALESCE((SELECT MAX(p.at) FROM session_states p
                    WHERE p.workspace_id=st.workspace_id AND p.session_id=st.session_id AND p.at<=$4),$4)
                    ORDER BY st.session_id,st.at"
                ),
                [
                    (&self.workspace).into(),
                    value.into(),
                    until.into(),
                    from.into(),
                ],
            ),
        )
        .await?;
        let current = self.current_run();
        let runs: Vec<(String, i64, i64)> = kernel_runs::Entity::find()
            .filter(kernel_runs::Column::WorkspaceId.eq(&self.workspace))
            .all(&tx)
            .await?
            .into_iter()
            .map(|run| {
                // This kernel runs now; any other, as far as it last said.
                let end = if current.as_ref() == Some(&run.id) {
                    now
                } else {
                    run.seen_at
                };
                (run.id, run.started_at, end)
            })
            .collect();
        let actors: Vec<String> = actors::Entity::find()
            .filter(actors::Column::WorkspaceId.eq(&self.workspace))
            .filter(actors::Column::Archived.eq(false))
            .all(&tx)
            .await?
            .into_iter()
            .map(|actor| actor.id)
            .collect();
        Ok(Shift {
            from,
            to,
            now,
            lanes: project(&seen, &runs, &actors, from, until, now),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(session: &str, actor: &str, at: i64, state: &str, run: &str) -> Seen {
        Seen {
            session_id: session.into(),
            actor_id: actor.into(),
            at,
            state: state.into(),
            reason: None,
            run_id: run.into(),
            archived_at: None,
        }
    }

    fn lane(segments: &[Segment]) -> Vec<(&str, i64, Option<i64>)> {
        segments.iter().map(|s| (s.kind, s.from, s.to)).collect()
    }

    #[test]
    fn overlapping_sessions_count_once_and_the_most_telling_state_shows() {
        let runs = [("r".to_owned(), 0, 1000)];
        let seen = [
            seen("a", "aspen", 100, "working", "r"),
            seen("a", "aspen", 300, "idle", "r"),
            seen("b", "aspen", 200, "working", "r"),
            seen("b", "aspen", 250, "asks", "r"),
            seen("b", "aspen", 260, "working", "r"),
            seen("b", "aspen", 400, "failed", "r"),
        ];
        let lanes = project(&seen, &runs, &["aspen".into()], 0, 1000, 2000);
        assert_eq!(
            lane(&lanes["aspen"]),
            [
                ("working", 100, Some(250)),
                ("asks", 250, Some(260)),
                ("working", 260, Some(400)),
                ("idle", 400, Some(1000)),
            ]
        );
    }

    #[test]
    fn a_state_ends_with_the_run_that_saw_it_and_no_run_is_unobserved() {
        // The first kernel stopped at 500; the next one started at 800 and runs now.
        let runs = [("r1".to_owned(), 0, 500), ("r2".to_owned(), 800, 1000)];
        let seen = [
            seen("a", "aspen", 100, "working", "r1"),
            seen("a", "aspen", 800, "failed", "r2"),
            seen("b", "birch", 50, "idle", "r1"),
        ];
        let lanes = project(
            &seen,
            &runs,
            &["aspen".into(), "birch".into(), "cedar".into()],
            0,
            1000,
            1000,
        );
        assert_eq!(
            lane(&lanes["aspen"]),
            [
                ("working", 100, Some(500)),
                ("unobserved", 500, Some(800)),
                ("failed", 800, None),
            ]
        );
        // Never seen again since: nobody knows what it did.
        assert_eq!(
            lane(&lanes["birch"]),
            [("idle", 50, Some(500)), ("unobserved", 500, None)]
        );
        assert_eq!(lane(&lanes["cedar"]), [("unobserved", 500, Some(800))]);
    }

    #[test]
    fn before_any_run_nothing_is_known_and_a_past_time_ends_where_it_ends() {
        let runs = [("r".to_owned(), 400, 2000)];
        let seen = [seen("a", "aspen", 500, "working", "r")];
        let lanes = project(&seen, &runs, &["aspen".into()], 0, 1000, 2000);
        assert_eq!(
            lane(&lanes["aspen"]),
            [("unobserved", 0, Some(400)), ("working", 500, Some(1000))]
        );
    }

    #[test]
    fn a_session_that_does_not_say_what_it_does_is_not_observed() {
        let runs = [("r".to_owned(), 0, 1000)];
        let seen = [
            seen("a", "aspen", 100, "unknown", "r"),
            seen("a", "aspen", 200, "idle", "r"),
            seen("a", "aspen", 300, "unknown", "r"),
            seen("a", "aspen", 350, "working", "r"),
        ];
        let lanes = project(&seen, &runs, &["aspen".into()], 0, 400, 1000);
        assert_eq!(
            lane(&lanes["aspen"]),
            [
                ("unobserved", 100, Some(200)),
                ("idle", 200, Some(300)),
                ("unobserved", 300, Some(350)),
                ("working", 350, Some(400)),
            ]
        );
    }

    #[test]
    fn a_stopped_session_is_at_rest_whichever_kernel_runs_until_it_is_archived() {
        // Stopped in a run that ended at 300; the next one runs from 500.
        let runs = [("r1".to_owned(), 0, 300), ("r2".to_owned(), 500, 2000)];
        let mut archived = seen("b", "birch", 100, "stopped", "r1");
        archived.archived_at = Some(700);
        let seen = [seen("a", "aspen", 100, "stopped", "r1"), archived];
        let lanes = project(
            &seen,
            &runs,
            &["aspen".into(), "birch".into()],
            0,
            1000,
            2000,
        );
        assert_eq!(
            lane(&lanes["aspen"]),
            [
                ("idle", 100, Some(300)),
                ("unobserved", 300, Some(500)),
                ("idle", 500, Some(1000)),
            ]
        );
        assert_eq!(
            lane(&lanes["birch"]),
            [
                ("idle", 100, Some(300)),
                ("unobserved", 300, Some(500)),
                ("idle", 500, Some(700)),
            ]
        );
    }

    #[test]
    fn a_failure_keeps_its_reason_and_another_reason_is_another_stretch() {
        let runs = [("r".to_owned(), 0, 1000)];
        let failed = |at, reason: &str| Seen {
            reason: Some(reason.into()),
            ..seen("a", "aspen", at, "failed", "r")
        };
        let seen = [
            failed(100, "Its computer went offline"),
            failed(200, "The link could not be confirmed"),
            seen("a", "aspen", 300, "idle", "r"),
        ];
        let lanes = project(&seen, &runs, &["aspen".into()], 0, 400, 1000);
        let reasons: Vec<_> = lanes["aspen"]
            .iter()
            .map(|s| (s.kind, s.from, s.reason.as_deref()))
            .collect();
        assert_eq!(
            reasons,
            [
                ("failed", 100, Some("Its computer went offline")),
                ("failed", 200, Some("The link could not be confirmed")),
                ("idle", 300, None),
            ]
        );
    }
}
