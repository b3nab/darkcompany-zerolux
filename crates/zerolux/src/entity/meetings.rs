use sea_orm::entity::prelude::*;

/// A meeting: a LiveKit room with its own conversation, which goes on after the call.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "meetings")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub workspace_id: String,
    #[sea_orm(primary_key, auto_increment = false, column_type = "Text")]
    pub id: String,
    /// Its own conversation.
    #[sea_orm(column_type = "Text")]
    pub conversation_id: String,
    /// The chat it was started from.
    #[sea_orm(column_type = "Text")]
    pub from_conversation_id: Option<String>,
    #[sea_orm(column_type = "Text")]
    pub title: String,
    #[sea_orm(column_type = "Text")]
    pub started_by: String,
    pub started_at: i64,
    /// None while it is live.
    pub ended_at: Option<i64>,
    /// Its LiveKit room's name.
    #[sea_orm(column_type = "Text")]
    pub room: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::workspace::Entity",
        from = "Column::WorkspaceId",
        to = "super::workspace::Column::Id",
        fk_name = "meetings_workspace_id_fkey"
    )]
    Workspace,
    #[sea_orm(
        belongs_to = "super::conversations::Entity",
        from = "(Column::WorkspaceId, Column::ConversationId)",
        to = "(super::conversations::Column::WorkspaceId, super::conversations::Column::Id)",
        fk_name = "meetings_conversation_id_fkey"
    )]
    Conversation,
    #[sea_orm(
        belongs_to = "super::conversations::Entity",
        from = "(Column::WorkspaceId, Column::FromConversationId)",
        to = "(super::conversations::Column::WorkspaceId, super::conversations::Column::Id)",
        fk_name = "meetings_from_conversation_id_fkey"
    )]
    FromConversation,
    #[sea_orm(
        belongs_to = "super::actors::Entity",
        from = "(Column::WorkspaceId, Column::StartedBy)",
        to = "(super::actors::Column::WorkspaceId, super::actors::Column::Id)",
        fk_name = "meetings_started_by_fkey"
    )]
    Starter,
}

impl ActiveModelBehavior for ActiveModel {}

impl super::schema::Definition for Entity {}
