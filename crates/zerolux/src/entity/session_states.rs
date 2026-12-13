use sea_orm::entity::prelude::*;

/// A session entering a state, as a kernel saw it: what the session's actor was doing from
/// then until its next state, or until that kernel stopped.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "session_states")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub workspace_id: String,
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub session_id: String,
    /// When, in ms: always later than the session's state before.
    #[sea_orm(primary_key, auto_increment = false)]
    pub at: i64,
    /// Whose work it is: the session's agent, or its person for a session of their own.
    #[sea_orm(column_type = "Text")]
    pub actor_id: String,
    /// What its person reads of it: `asks`, `working`, `failed` or `idle`; or, kept apart,
    /// `unknown` while it starts or does not say what it does, and `stopped`, at rest until
    /// written to again.
    #[sea_orm(column_type = "Text")]
    pub state: String,
    /// Why it failed, when it says.
    #[sea_orm(column_type = "Text", nullable)]
    pub reason: Option<String>,
    /// The kernel run that saw it.
    #[sea_orm(column_type = "Text")]
    pub run_id: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::workspace::Entity",
        from = "Column::WorkspaceId",
        to = "super::workspace::Column::Id",
        fk_name = "session_states_workspace_id_fkey"
    )]
    Workspace,
    #[sea_orm(
        belongs_to = "super::sessions::Entity",
        from = "(Column::WorkspaceId, Column::SessionId)",
        to = "(super::sessions::Column::WorkspaceId, super::sessions::Column::Id)",
        on_delete = "Cascade",
        fk_name = "session_states_session_id_fkey"
    )]
    Session,
    #[sea_orm(
        belongs_to = "super::actors::Entity",
        from = "(Column::WorkspaceId, Column::ActorId)",
        to = "(super::actors::Column::WorkspaceId, super::actors::Column::Id)",
        fk_name = "session_states_actor_id_fkey"
    )]
    Actor,
    #[sea_orm(
        belongs_to = "super::kernel_runs::Entity",
        from = "(Column::WorkspaceId, Column::RunId)",
        to = "(super::kernel_runs::Column::WorkspaceId, super::kernel_runs::Column::Id)",
        fk_name = "session_states_run_id_fkey"
    )]
    Run,
}

impl ActiveModelBehavior for ActiveModel {}

impl super::schema::Definition for Entity {
    fn constraints(
        _: sea_orm::DatabaseBackend,
        table: &mut sea_orm::sea_query::TableCreateStatement,
        indexes: &mut Vec<sea_orm::sea_query::IndexCreateStatement>,
    ) {
        use sea_orm::sea_query::{Expr, ExprTrait, Index};
        table.check(
            Expr::col(Column::State)
                .is_in(["asks", "working", "failed", "idle", "unknown", "stopped"]),
        );
        indexes.push(
            Index::create()
                .name("session_states_at")
                .table(Entity)
                .col(Column::WorkspaceId)
                .col(Column::At)
                .take(),
        );
    }
}
