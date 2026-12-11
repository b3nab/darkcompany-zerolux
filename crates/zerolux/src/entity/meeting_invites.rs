use sea_orm::entity::prelude::*;

/// An agent a person brought into a meeting.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "meeting_invites")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub workspace_id: String,
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub meeting_id: String,
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub actor_id: String,
    #[sea_orm(column_type = "Text")]
    pub invited_by: String,
    pub invited_at: i64,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::workspace::Entity",
        from = "Column::WorkspaceId",
        to = "super::workspace::Column::Id",
        fk_name = "meeting_invites_workspace_id_fkey"
    )]
    Workspace,
    #[sea_orm(
        belongs_to = "super::meetings::Entity",
        from = "(Column::WorkspaceId, Column::MeetingId)",
        to = "(super::meetings::Column::WorkspaceId, super::meetings::Column::Id)",
        fk_name = "meeting_invites_meeting_id_fkey"
    )]
    Meeting,
    #[sea_orm(
        belongs_to = "super::actors::Entity",
        from = "(Column::WorkspaceId, Column::ActorId)",
        to = "(super::actors::Column::WorkspaceId, super::actors::Column::Id)",
        fk_name = "meeting_invites_actor_id_fkey"
    )]
    Agent,
    #[sea_orm(
        belongs_to = "super::actors::Entity",
        from = "(Column::WorkspaceId, Column::InvitedBy)",
        to = "(super::actors::Column::WorkspaceId, super::actors::Column::Id)",
        fk_name = "meeting_invites_invited_by_fkey"
    )]
    Inviter,
}

impl ActiveModelBehavior for ActiveModel {}

impl super::schema::Definition for Entity {}
