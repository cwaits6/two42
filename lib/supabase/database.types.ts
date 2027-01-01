
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "about_page": {
                  Row: {
                    "body": string,"group_id": string,"org_id": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"group_id": string,"org_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "body"?: string,"group_id"?: string,"org_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "about_page_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "about_page_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"access_requests": {
                  Row: {
                    "approved_role": string | null,"created_at": string,"email": string,"group_approved_at": string | null,"group_approved_by": string | null,"group_id": string | null,"group_invite_id": string | null,"id": string,"invite_token": string | null,"message": string | null,"name": string,"org_id": string,"reviewed_at": string | null,"reviewed_by": string | null,"signup_token": string | null,"status": string,"token_expires_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_role"?: string | null,"created_at"?: string,"email": string,"group_approved_at"?: string | null,"group_approved_by"?: string | null,"group_id"?: string | null,"group_invite_id"?: string | null,"id"?: string,"invite_token"?: string | null,"message"?: string | null,"name": string,"org_id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"signup_token"?: string | null,"status"?: string,"token_expires_at"?: string | null
                  }
                  Update: {
                    "approved_role"?: string | null,"created_at"?: string,"email"?: string,"group_approved_at"?: string | null,"group_approved_by"?: string | null,"group_id"?: string | null,"group_invite_id"?: string | null,"id"?: string,"invite_token"?: string | null,"message"?: string | null,"name"?: string,"org_id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"signup_token"?: string | null,"status"?: string,"token_expires_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "access_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "access_requests_group_invite_id_fkey"
      columns: ["group_invite_id","org_id"]
isOneToOne: false
      referencedRelation: "group_invites"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "access_requests_invite_token_fkey"
      columns: ["invite_token","org_id"]
isOneToOne: false
      referencedRelation: "family_invites"
      referencedColumns: ["token","org_id"]
    },{
      foreignKeyName: "access_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"account_dates": {
                  Row: {
                    "account_created_at": string | null,"org_id": string,"profile_created_at": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_created_at"?: string | null,"org_id"?: string,"profile_created_at": string,"profile_id": string
                  }
                  Update: {
                    "account_created_at"?: string | null,"org_id"?: string,"profile_created_at"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_dates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "account_dates_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "account_dates_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"announcement_comment_push_sends": {
                  Row: {
                    "attempted_at": string | null,"claimed_at": string,"comment_id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempted_at"?: string | null,"claimed_at"?: string,"comment_id": string,"org_id"?: string
                  }
                  Update: {
                    "attempted_at"?: string | null,"claimed_at"?: string,"comment_id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcement_comment_push_sends_comment_fkey"
      columns: ["comment_id","org_id"]
isOneToOne: false
      referencedRelation: "announcement_comments"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_comment_push_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"announcement_comments": {
                  Row: {
                    "announcement_id": string,"author_id": string,"body": string,"created_at": string,"edited_at": string | null,"id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_id": string,"author_id"?: string,"body": string,"created_at"?: string,"edited_at"?: string | null,"id"?: string,"org_id"?: string
                  }
                  Update: {
                    "announcement_id"?: string,"author_id"?: string,"body"?: string,"created_at"?: string,"edited_at"?: string | null,"id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcement_comments_announcement_fkey"
      columns: ["announcement_id","org_id"]
isOneToOne: false
      referencedRelation: "announcements"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_comments_author_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_comments_author_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_comments_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"announcement_push_sends": {
                  Row: {
                    "announcement_id": string,"attempted_at": string | null,"claimed_at": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_id": string,"attempted_at"?: string | null,"claimed_at"?: string,"org_id"?: string
                  }
                  Update: {
                    "announcement_id"?: string,"attempted_at"?: string | null,"claimed_at"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcement_push_sends_announcement_fkey"
      columns: ["announcement_id","org_id"]
isOneToOne: false
      referencedRelation: "announcements"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_push_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"announcement_reactions": {
                  Row: {
                    "announcement_id": string,"created_at": string,"emoji": string,"id": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_id": string,"created_at"?: string,"emoji": string,"id"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Update: {
                    "announcement_id"?: string,"created_at"?: string,"emoji"?: string,"id"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcement_reactions_announcement_fkey"
      columns: ["announcement_id","org_id"]
isOneToOne: false
      referencedRelation: "announcements"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_reactions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "announcement_reactions_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcement_reactions_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"announcements": {
                  Row: {
                    "author_id": string | null,"content": string,"created_at": string,"group_id": string,"id": string,"is_published": boolean,"org_id": string,"published_at": string | null,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id"?: string | null,"content": string,"created_at"?: string,"group_id": string,"id"?: string,"is_published"?: boolean,"org_id"?: string,"published_at"?: string | null,"title": string
                  }
                  Update: {
                    "author_id"?: string | null,"content"?: string,"created_at"?: string,"group_id"?: string,"id"?: string,"is_published"?: boolean,"org_id"?: string,"published_at"?: string | null,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcements_author_id_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcements_author_id_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcements_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "announcements_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"blocked_people": {
                  Row: {
                    "blocked_id": string,"blocker_id": string,"created_at": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_id": string,"blocker_id": string,"created_at"?: string,"org_id"?: string
                  }
                  Update: {
                    "blocked_id"?: string,"blocker_id"?: string,"created_at"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "blocked_people_blocked_fkey"
      columns: ["blocked_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "blocked_people_blocked_fkey"
      columns: ["blocked_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "blocked_people_blocker_fkey"
      columns: ["blocker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "blocked_people_blocker_fkey"
      columns: ["blocker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "blocked_people_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"calendar_subscription_tokens": {
                  Row: {
                    "created_at": string,"expires_at": string,"id": string,"org_id": string,"token_hash": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at": string,"id"?: string,"org_id"?: string,"token_hash": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"id"?: string,"org_id"?: string,"token_hash"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "calendar_subscription_tokens_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "calendar_subscription_tokens_user_id_fkey"
      columns: ["user_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "calendar_subscription_tokens_user_id_fkey"
      columns: ["user_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"class_teachers": {
                  Row: {
                    "bio": string,"created_at": string,"group_id": string,"id": string,"org_id": string,"profile_id": string,"sort_order": number,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bio"?: string,"created_at"?: string,"group_id": string,"id"?: string,"org_id"?: string,"profile_id": string,"sort_order"?: number,"title"?: string
                  }
                  Update: {
                    "bio"?: string,"created_at"?: string,"group_id"?: string,"id"?: string,"org_id"?: string,"profile_id"?: string,"sort_order"?: number,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "class_teachers_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "class_teachers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "class_teachers_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "class_teachers_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"content_reports": {
                  Row: {
                    "announcement_comment_id": string | null,"author_profile_id": string | null,"copy_avatar_url": string | null,"copy_avatar_version": string | null,"copy_body": string | null,"copy_ciphertext": string | null,"copy_is_anonymous": boolean,"created_at": string,"group_id": string | null,"id": string,"kind": string,"note": string | null,"org_id": string,"parent_id": string | null,"parent_title": string | null,"prayer_comment_id": string | null,"prayer_request_id": string | null,"reported_profile_id": string | null,"reporter_id": string | null,"resolution": string | null,"resolved_at": string | null,"resolved_by": string | null,"target_id": string,"has_reported_photo": boolean | null
                  }
                  ComputedFields: "has_reported_photo"
                  Insert: {
                    "announcement_comment_id"?: string | null,"author_profile_id"?: string | null,"copy_avatar_url"?: string | null,"copy_avatar_version"?: string | null,"copy_body"?: string | null,"copy_ciphertext"?: string | null,"copy_is_anonymous"?: boolean,"created_at"?: string,"group_id"?: string | null,"id"?: string,"kind": string,"note"?: string | null,"org_id"?: string,"parent_id"?: string | null,"parent_title"?: string | null,"prayer_comment_id"?: string | null,"prayer_request_id"?: string | null,"reported_profile_id"?: string | null,"reporter_id"?: string | null,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"target_id": string
                  }
                  Update: {
                    "announcement_comment_id"?: string | null,"author_profile_id"?: string | null,"copy_avatar_url"?: string | null,"copy_avatar_version"?: string | null,"copy_body"?: string | null,"copy_ciphertext"?: string | null,"copy_is_anonymous"?: boolean,"created_at"?: string,"group_id"?: string | null,"id"?: string,"kind"?: string,"note"?: string | null,"org_id"?: string,"parent_id"?: string | null,"parent_title"?: string | null,"prayer_comment_id"?: string | null,"prayer_request_id"?: string | null,"reported_profile_id"?: string | null,"reporter_id"?: string | null,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"target_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "content_reports_announcement_comment_fkey"
      columns: ["announcement_comment_id","org_id"]
isOneToOne: false
      referencedRelation: "announcement_comments"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_author_fkey"
      columns: ["author_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_author_fkey"
      columns: ["author_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_group_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "content_reports_prayer_comment_fkey"
      columns: ["prayer_comment_id","org_id"]
isOneToOne: false
      referencedRelation: "prayer_comments"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_prayer_request_fkey"
      columns: ["prayer_request_id","org_id"]
isOneToOne: false
      referencedRelation: "prayer_requests"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_prayer_request_fkey"
      columns: ["prayer_request_id","org_id"]
isOneToOne: false
      referencedRelation: "prayer_wall"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_reported_profile_fkey"
      columns: ["reported_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_reported_profile_fkey"
      columns: ["reported_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_reporter_fkey"
      columns: ["reporter_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_reporter_fkey"
      columns: ["reporter_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_resolved_by_fkey"
      columns: ["resolved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "content_reports_resolved_by_fkey"
      columns: ["resolved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"conversation_members": {
                  Row: {
                    "added_by": string | null,"conversation_id": string,"joined_at": string,"last_read_seq": number,"left_at": string | null,"muted": boolean,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"conversation_id": string,"joined_at"?: string,"last_read_seq"?: number,"left_at"?: string | null,"muted"?: boolean,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "added_by"?: string | null,"conversation_id"?: string,"joined_at"?: string,"last_read_seq"?: number,"left_at"?: string | null,"muted"?: boolean,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_members_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversation_members_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversation_members_conversation_fkey"
      columns: ["conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversation_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_members_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversation_members_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"conversation_pending_changes": {
                  Row: {
                    "change": string,"conversation_id": string,"created_at": string,"device_id": string | null,"id": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "change": string,"conversation_id": string,"created_at"?: string,"device_id"?: string | null,"id"?: string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "change"?: string,"conversation_id"?: string,"created_at"?: string,"device_id"?: string | null,"id"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_pending_changes_conversation_fkey"
      columns: ["conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversation_pending_changes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversations": {
                  Row: {
                    "created_at": string,"created_by": string | null,"direct_key": string | null,"epoch": number,"event_id": string | null,"group_id": string | null,"id": string,"kind": string,"last_seq": number,"org_id": string,"team_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"direct_key"?: string | null,"epoch"?: number,"event_id"?: string | null,"group_id"?: string | null,"id"?: string,"kind": string,"last_seq"?: number,"org_id"?: string,"team_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"direct_key"?: string | null,"epoch"?: number,"event_id"?: string | null,"group_id"?: string | null,"id"?: string,"kind"?: string,"last_seq"?: number,"org_id"?: string,"team_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversations_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversations_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversations_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversations_group_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "conversations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversations_team_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"devices": {
                  Row: {
                    "created_at": string,"credential_key": string,"id": string,"last_seen_at": string,"org_id": string,"profile_id": string,"signed_out_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credential_key": string,"id": string,"last_seen_at"?: string,"org_id"?: string,"profile_id": string,"signed_out_at"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"credential_key"?: string,"id"?: string,"last_seen_at"?: string,"org_id"?: string,"profile_id"?: string,"signed_out_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "devices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "devices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "devices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_answer_changes": {
                  Row: {
                    "changes": NonNullable<Json>,"created_at": string,"event_id": string,"id": number,"occurrence_date": string | null,"org_id": string,"profile_id": string,"save_id": string,"saved_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "changes": NonNullable<Json>,"created_at"?: string,"event_id": string,"id"?: never,"occurrence_date"?: string | null,"org_id"?: string,"profile_id": string,"save_id": string,"saved_by"?: string | null
                  }
                  Update: {
                    "changes"?: NonNullable<Json>,"created_at"?: string,"event_id"?: string,"id"?: never,"occurrence_date"?: string | null,"org_id"?: string,"profile_id"?: string,"save_id"?: string,"saved_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_changes_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_changes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_answer_changes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_changes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_changes_saved_by_fkey"
      columns: ["saved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_changes_saved_by_fkey"
      columns: ["saved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_answer_choices": {
                  Row: {
                    "choice": string,"event_id": string,"org_id": string,"profile_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "choice": string,"event_id": string,"org_id"?: string,"profile_id": string,"updated_at"?: string
                  }
                  Update: {
                    "choice"?: string,"event_id"?: string,"org_id"?: string,"profile_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_choices_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_choices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_answer_choices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_choices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_answer_counts": {
                  Row: {
                    "childcare_kids": number,"event_id": string,"family_id": string | null,"id": string,"occurrence_date": string,"org_id": string,"others_adults": number,"others_kids": number,"profile_id": string | null,"series_childcare": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "childcare_kids"?: number,"event_id": string,"family_id"?: string | null,"id"?: string,"occurrence_date": string,"org_id"?: string,"others_adults"?: number,"others_kids"?: number,"profile_id"?: string | null,"series_childcare"?: number | null
                  }
                  Update: {
                    "childcare_kids"?: number,"event_id"?: string,"family_id"?: string | null,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"others_adults"?: number,"others_kids"?: number,"profile_id"?: string | null,"series_childcare"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_counts_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_counts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_answer_counts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_counts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_answer_food_needs": {
                  Row: {
                    "event_id": string,"food_needs": string | null,"id": string,"occurrence_date": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"food_needs"?: string | null,"id"?: string,"occurrence_date": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "event_id"?: string,"food_needs"?: string | null,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_food_needs_answer_fkey"
      columns: ["event_id","profile_id","occurrence_date","org_id"]
isOneToOne: false
      referencedRelation: "rsvps"
      referencedColumns: ["event_id","user_id","occurrence_date","org_id"]
    },{
      foreignKeyName: "event_answer_food_needs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_answer_notes": {
                  Row: {
                    "event_id": string,"from_series": boolean,"id": string,"note": string,"occurrence_date": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"from_series"?: boolean,"id"?: string,"note": string,"occurrence_date": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "event_id"?: string,"from_series"?: boolean,"id"?: string,"note"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_notes_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_notes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_answer_notes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_notes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_answer_tells": {
                  Row: {
                    "change_id": number,"claimed_at": string | null,"host_id": string,"is_known": boolean,"mode": string,"notice_id": string | null,"org_id": string,"pushed_at": string | null,"settled_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "change_id": number,"claimed_at"?: string | null,"host_id": string,"is_known"?: boolean,"mode": string,"notice_id"?: string | null,"org_id"?: string,"pushed_at"?: string | null,"settled_at"?: string | null
                  }
                  Update: {
                    "change_id"?: number,"claimed_at"?: string | null,"host_id"?: string,"is_known"?: boolean,"mode"?: string,"notice_id"?: string | null,"org_id"?: string,"pushed_at"?: string | null,"settled_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_answer_tells_change_fkey"
      columns: ["change_id","org_id"]
isOneToOne: false
      referencedRelation: "event_answer_changes"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_tells_host_fkey"
      columns: ["host_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_tells_host_fkey"
      columns: ["host_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_answer_tells_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_calendars": {
                  Row: {
                    "color": string | null,"created_at": string,"created_by": string | null,"group_id": string,"id": string,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string | null,"created_at"?: string,"created_by"?: string | null,"group_id": string,"id"?: string,"name": string,"org_id"?: string
                  }
                  Update: {
                    "color"?: string | null,"created_at"?: string,"created_by"?: string | null,"group_id"?: string,"id"?: string,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_calendars_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_calendars_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_calendars_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_calendars_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_chat_people": {
                  Row: {
                    "conversation_id": string,"org_id": string,"profile_id": string,"since_seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id": string,"org_id"?: string,"profile_id": string,"since_seq"?: number
                  }
                  Update: {
                    "conversation_id"?: string,"org_id"?: string,"profile_id"?: string,"since_seq"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_chat_people_conversation_fkey"
      columns: ["conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_chat_people_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_chat_people_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_chat_people_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_choice_answers": {
                  Row: {
                    "choice_id": string,"event_id": string,"id": string,"occurrence_date": string,"org_id": string,"profile_id": string,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "choice_id": string,"event_id": string,"id"?: string,"occurrence_date": string,"org_id"?: string,"profile_id": string,"question_id": string
                  }
                  Update: {
                    "choice_id"?: string,"event_id"?: string,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_choice_answers_answer_fkey"
      columns: ["event_id","profile_id","occurrence_date","org_id"]
isOneToOne: false
      referencedRelation: "rsvps"
      referencedColumns: ["event_id","user_id","occurrence_date","org_id"]
    },{
      foreignKeyName: "event_choice_answers_choice_fkey"
      columns: ["choice_id","question_id","org_id"]
isOneToOne: false
      referencedRelation: "event_question_choices"
      referencedColumns: ["id","question_id","org_id"]
    },{
      foreignKeyName: "event_choice_answers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_choice_answers_question_fkey"
      columns: ["question_id","event_id","org_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id","event_id","org_id"]
    }
                  ]
                },"event_hosts": {
                  Row: {
                    "created_at": string,"event_id": string,"group_id": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"group_id": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"group_id"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_hosts_event_fkey"
      columns: ["event_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "event_hosts_member_fkey"
      columns: ["group_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","profile_id","org_id"]
    },{
      foreignKeyName: "event_hosts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_hosts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_hosts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_invitation_people": {
                  Row: {
                    "claimed_at": string | null,"email_after": string | null,"event_id": string,"org_id": string,"profile_id": string,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"email_after"?: string | null,"event_id": string,"org_id"?: string,"profile_id": string,"state"?: string
                  }
                  Update: {
                    "claimed_at"?: string | null,"email_after"?: string | null,"event_id"?: string,"org_id"?: string,"profile_id"?: string,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_invitation_people_invitation_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "event_invitations"
      referencedColumns: ["event_id","org_id"]
    },{
      foreignKeyName: "event_invitation_people_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_invitation_people_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_invitation_people_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_invitations": {
                  Row: {
                    "added_by": string | null,"created_at": string,"event_id": string,"finished_at": string | null,"listed_at": string | null,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"created_at"?: string,"event_id": string,"finished_at"?: string | null,"listed_at"?: string | null,"org_id"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"created_at"?: string,"event_id"?: string,"finished_at"?: string | null,"listed_at"?: string | null,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_invitations_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_invitations_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_invitations_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: true
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_invitations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_item_dates": {
                  Row: {
                    "event_id": string,"group_id": string,"is_removed": boolean,"item_id": string,"name": string | null,"needed": number | null,"occurrence_date": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"group_id": string,"is_removed"?: boolean,"item_id": string,"name"?: string | null,"needed"?: number | null,"occurrence_date": string,"org_id"?: string
                  }
                  Update: {
                    "event_id"?: string,"group_id"?: string,"is_removed"?: boolean,"item_id"?: string,"name"?: string | null,"needed"?: number | null,"occurrence_date"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_item_dates_item_fkey"
      columns: ["item_id","org_id","event_id","group_id"]
isOneToOne: false
      referencedRelation: "event_items"
      referencedColumns: ["id","org_id","event_id","group_id"]
    },{
      foreignKeyName: "event_item_dates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_item_notices": {
                  Row: {
                    "claimed_at": string | null,"created_at": string,"email_after": string | null,"host_id": string | null,"org_id": string,"recipient_id": string,"signup_id": string,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"host_id"?: string | null,"org_id"?: string,"recipient_id": string,"signup_id": string,"state"?: string
                  }
                  Update: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"host_id"?: string | null,"org_id"?: string,"recipient_id"?: string,"signup_id"?: string,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_item_notices_host_fkey"
      columns: ["host_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_notices_host_fkey"
      columns: ["host_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_notices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_item_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_notices_signup_fkey"
      columns: ["signup_id","org_id"]
isOneToOne: false
      referencedRelation: "event_item_signups"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_item_signups": {
                  Row: {
                    "assigned_by": string | null,"created_at": string,"event_id": string,"family_id": string | null,"group_id": string,"id": string,"item_id": string,"note": string | null,"occurrence_date": string,"org_id": string,"profile_id": string | null,"signed_up_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_by"?: string | null,"created_at"?: string,"event_id": string,"family_id"?: string | null,"group_id": string,"id"?: string,"item_id": string,"note"?: string | null,"occurrence_date": string,"org_id"?: string,"profile_id"?: string | null,"signed_up_by"?: string | null
                  }
                  Update: {
                    "assigned_by"?: string | null,"created_at"?: string,"event_id"?: string,"family_id"?: string | null,"group_id"?: string,"id"?: string,"item_id"?: string,"note"?: string | null,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string | null,"signed_up_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_item_signups_assigned_by_fkey"
      columns: ["assigned_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_assigned_by_fkey"
      columns: ["assigned_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_item_fkey"
      columns: ["item_id","org_id","event_id","group_id"]
isOneToOne: false
      referencedRelation: "event_items"
      referencedColumns: ["id","org_id","event_id","group_id"]
    },{
      foreignKeyName: "event_item_signups_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_item_signups_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_signed_up_by_fkey"
      columns: ["signed_up_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_item_signups_signed_up_by_fkey"
      columns: ["signed_up_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_items": {
                  Row: {
                    "added_by": string | null,"closed_at": string | null,"created_at": string,"event_id": string,"group_id": string,"id": string,"is_member_added": boolean,"name": string,"needed": number,"occurrence_date": string | null,"opened_at": string,"org_id": string,"event_item_has_ended_date": boolean | null,"event_item_keep_ended": undefined | null
                  }
                  ComputedFields: "event_item_has_ended_date" | "event_item_keep_ended"
                  Insert: {
                    "added_by"?: string | null,"closed_at"?: string | null,"created_at"?: string,"event_id": string,"group_id": string,"id"?: string,"is_member_added"?: boolean,"name": string,"needed"?: number,"occurrence_date"?: string | null,"opened_at"?: string,"org_id"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"closed_at"?: string | null,"created_at"?: string,"event_id"?: string,"group_id"?: string,"id"?: string,"is_member_added"?: boolean,"name"?: string,"needed"?: number,"occurrence_date"?: string | null,"opened_at"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_items_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_items_added_by_fkey"
      columns: ["added_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_items_event_fkey"
      columns: ["event_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "event_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_message_readers": {
                  Row: {
                    "about": (string)[],"is_own": boolean,"message_id": string,"org_id": string,"reader_id": string,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "about"?: (string)[],"is_own": boolean,"message_id": string,"org_id"?: string,"reader_id": string,"state"?: string
                  }
                  Update: {
                    "about"?: (string)[],"is_own"?: boolean,"message_id"?: string,"org_id"?: string,"reader_id"?: string,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_message_readers_message_fkey"
      columns: ["message_id","org_id"]
isOneToOne: false
      referencedRelation: "event_messages"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_message_readers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_message_readers_reader_fkey"
      columns: ["reader_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_message_readers_reader_fkey"
      columns: ["reader_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_messages": {
                  Row: {
                    "body": string,"choice": string,"created_at": string,"date_event_id": string | null,"ends_at": string,"event_id": string,"finished_at": string | null,"id": string,"lost_on": string | null,"missed": number | null,"org_id": string,"people": number | null,"request_id": string,"sender_id": string | null,"sent_for": string,"step": number | null,"waiting": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"choice": string,"created_at"?: string,"date_event_id"?: string | null,"ends_at": string,"event_id": string,"finished_at"?: string | null,"id"?: string,"lost_on"?: string | null,"missed"?: number | null,"org_id"?: string,"people"?: number | null,"request_id": string,"sender_id"?: string | null,"sent_for": string,"step"?: number | null,"waiting"?: number | null
                  }
                  Update: {
                    "body"?: string,"choice"?: string,"created_at"?: string,"date_event_id"?: string | null,"ends_at"?: string,"event_id"?: string,"finished_at"?: string | null,"id"?: string,"lost_on"?: string | null,"missed"?: number | null,"org_id"?: string,"people"?: number | null,"request_id"?: string,"sender_id"?: string | null,"sent_for"?: string,"step"?: number | null,"waiting"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_messages_date_event_fkey"
      columns: ["date_event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_messages_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_messages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_messages_sender_fkey"
      columns: ["sender_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_messages_sender_fkey"
      columns: ["sender_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_notice_dates": {
                  Row: {
                    "event_id": string,"is_about": boolean,"notice_id": string,"occurrence_date": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"is_about": boolean,"notice_id": string,"occurrence_date": string,"org_id"?: string
                  }
                  Update: {
                    "event_id"?: string,"is_about"?: boolean,"notice_id"?: string,"occurrence_date"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_notice_dates_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notice_dates_notice_fkey"
      columns: ["notice_id","org_id"]
isOneToOne: false
      referencedRelation: "event_notices"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notice_dates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_notice_readers": {
                  Row: {
                    "about": (string)[],"email": string,"facts": NonNullable<Json>,"is_own": boolean,"notice_id": string,"org_id": string,"profile_id": string,"push": string,"waiting": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "about"?: (string)[],"email"?: string,"facts"?: NonNullable<Json>,"is_own": boolean,"notice_id": string,"org_id"?: string,"profile_id": string,"push"?: string,"waiting"?: (string)[]
                  }
                  Update: {
                    "about"?: (string)[],"email"?: string,"facts"?: NonNullable<Json>,"is_own"?: boolean,"notice_id"?: string,"org_id"?: string,"profile_id"?: string,"push"?: string,"waiting"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_notice_readers_notice_fkey"
      columns: ["notice_id","org_id"]
isOneToOne: false
      referencedRelation: "event_notices"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notice_readers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_notice_readers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notice_readers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_notices": {
                  Row: {
                    "action": string,"author_id": string | null,"created_at": string,"event_id": string | null,"facts": NonNullable<Json>,"from_slot": number | null,"group_id": string,"id": string,"missed": boolean,"note": string | null,"occurrence_date": string | null,"opened_xid": number,"org_id": string,"request_id": string,"scope": string,"sent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"author_id"?: string | null,"created_at"?: string,"event_id"?: string | null,"facts"?: NonNullable<Json>,"from_slot"?: number | null,"group_id": string,"id"?: string,"missed"?: boolean,"note"?: string | null,"occurrence_date"?: string | null,"opened_xid": number,"org_id"?: string,"request_id": string,"scope": string,"sent_at"?: string | null
                  }
                  Update: {
                    "action"?: string,"author_id"?: string | null,"created_at"?: string,"event_id"?: string | null,"facts"?: NonNullable<Json>,"from_slot"?: number | null,"group_id"?: string,"id"?: string,"missed"?: boolean,"note"?: string | null,"occurrence_date"?: string | null,"opened_xid"?: number,"org_id"?: string,"request_id"?: string,"scope"?: string,"sent_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_notices_author_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notices_author_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notices_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notices_group_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_notices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_others_choices": {
                  Row: {
                    "choice_id": string,"counts_id": string,"id": string,"org_id": string,"people": number,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "choice_id": string,"counts_id": string,"id"?: string,"org_id"?: string,"people": number,"question_id": string
                  }
                  Update: {
                    "choice_id"?: string,"counts_id"?: string,"id"?: string,"org_id"?: string,"people"?: number,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_others_choices_choice_fkey"
      columns: ["choice_id","question_id","org_id"]
isOneToOne: false
      referencedRelation: "event_question_choices"
      referencedColumns: ["id","question_id","org_id"]
    },{
      foreignKeyName: "event_others_choices_counts_fkey"
      columns: ["counts_id","org_id"]
isOneToOne: false
      referencedRelation: "event_answer_counts"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_others_choices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_question_choices": {
                  Row: {
                    "id": string,"label": string,"org_id": string,"position": number,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"label": string,"org_id"?: string,"position": number,"question_id": string
                  }
                  Update: {
                    "id"?: string,"label"?: string,"org_id"?: string,"position"?: number,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_question_choices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_question_choices_question_fkey"
      columns: ["question_id","org_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_questions": {
                  Row: {
                    "event_id": string,"id": string,"is_required": boolean,"kind": string,"org_id": string,"position": number,"prompt": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"id"?: string,"is_required"?: boolean,"kind": string,"org_id"?: string,"position": number,"prompt": string
                  }
                  Update: {
                    "event_id"?: string,"id"?: string,"is_required"?: boolean,"kind"?: string,"org_id"?: string,"position"?: number,"prompt"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_questions_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_questions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_reminder_passes": {
                  Row: {
                    "event_id": string,"kind": string,"occurrence_date": string,"org_id": string,"started_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"kind"?: string,"occurrence_date": string,"org_id"?: string,"started_at"?: string
                  }
                  Update: {
                    "event_id"?: string,"kind"?: string,"occurrence_date"?: string,"org_id"?: string,"started_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_reminder_passes_event_id_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_reminder_passes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_reminder_sends": {
                  Row: {
                    "claimed_at": string | null,"event_id": string,"kind": string,"message": string,"occurrence_date": string,"org_id": string,"profile_id": string,"pushed_at": string | null,"sent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"event_id": string,"kind"?: string,"message"?: string,"occurrence_date": string,"org_id"?: string,"profile_id": string,"pushed_at"?: string | null,"sent_at"?: string | null
                  }
                  Update: {
                    "claimed_at"?: string | null,"event_id"?: string,"kind"?: string,"message"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string,"pushed_at"?: string | null,"sent_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_reminder_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_reminder_sends_pass_fkey"
      columns: ["event_id","occurrence_date","kind","org_id"]
isOneToOne: false
      referencedRelation: "event_reminder_passes"
      referencedColumns: ["event_id","occurrence_date","kind","org_id"]
    },{
      foreignKeyName: "event_reminder_sends_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_reminder_sends_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_removals": {
                  Row: {
                    "created_at": string,"event_id": string,"group_id": string,"id": string,"occurrence_date": string | null,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"group_id": string,"id"?: string,"occurrence_date"?: string | null,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"group_id"?: string,"id"?: string,"occurrence_date"?: string | null,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_removals_event_fkey"
      columns: ["event_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "event_removals_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_removals_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_removals_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_series_answers": {
                  Row: {
                    "created_at": string,"event_id": string,"group_id": string,"org_id": string,"profile_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"group_id": string,"org_id"?: string,"profile_id": string,"status": string
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"group_id"?: string,"org_id"?: string,"profile_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_answers_event_fkey"
      columns: ["event_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "event_series_answers_member_fkey"
      columns: ["group_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","profile_id","org_id"]
    },{
      foreignKeyName: "event_series_answers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_series_choice_answers": {
                  Row: {
                    "choice_id": string,"event_id": string,"org_id": string,"profile_id": string,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "choice_id": string,"event_id": string,"org_id"?: string,"profile_id": string,"question_id": string
                  }
                  Update: {
                    "choice_id"?: string,"event_id"?: string,"org_id"?: string,"profile_id"?: string,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_choice_answers_answer_fkey"
      columns: ["event_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "event_series_answers"
      referencedColumns: ["event_id","profile_id","org_id"]
    },{
      foreignKeyName: "event_series_choice_answers_choice_fkey"
      columns: ["choice_id","question_id","org_id"]
isOneToOne: false
      referencedRelation: "event_question_choices"
      referencedColumns: ["id","question_id","org_id"]
    },{
      foreignKeyName: "event_series_choice_answers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_choice_answers_question_fkey"
      columns: ["question_id","event_id","org_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id","event_id","org_id"]
    }
                  ]
                },"event_series_counts": {
                  Row: {
                    "childcare_kids": number,"event_id": string,"family_id": string | null,"id": string,"org_id": string,"others_adults": number,"others_kids": number,"profile_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "childcare_kids"?: number,"event_id": string,"family_id"?: string | null,"id"?: string,"org_id"?: string,"others_adults"?: number,"others_kids"?: number,"profile_id"?: string | null
                  }
                  Update: {
                    "childcare_kids"?: number,"event_id"?: string,"family_id"?: string | null,"id"?: string,"org_id"?: string,"others_adults"?: number,"others_kids"?: number,"profile_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_counts_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_counts_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_counts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_counts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_counts_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_series_food_needs": {
                  Row: {
                    "event_id": string,"food_needs": string | null,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"food_needs"?: string | null,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "event_id"?: string,"food_needs"?: string | null,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_food_needs_answer_fkey"
      columns: ["event_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "event_series_answers"
      referencedColumns: ["event_id","profile_id","org_id"]
    },{
      foreignKeyName: "event_series_food_needs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_series_notes": {
                  Row: {
                    "event_id": string,"note": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"note": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "event_id"?: string,"note"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_notes_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_notes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_notes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_notes_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"event_series_others_choices": {
                  Row: {
                    "choice_id": string,"counts_id": string,"org_id": string,"people": number,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "choice_id": string,"counts_id": string,"org_id"?: string,"people": number,"question_id": string
                  }
                  Update: {
                    "choice_id"?: string,"counts_id"?: string,"org_id"?: string,"people"?: number,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_others_choices_choice_fkey"
      columns: ["choice_id","question_id","org_id"]
isOneToOne: false
      referencedRelation: "event_question_choices"
      referencedColumns: ["id","question_id","org_id"]
    },{
      foreignKeyName: "event_series_others_choices_counts_fkey"
      columns: ["counts_id","org_id"]
isOneToOne: false
      referencedRelation: "event_series_counts"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_others_choices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"event_series_short_answers": {
                  Row: {
                    "answer": string,"event_id": string,"org_id": string,"profile_id": string,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": string,"event_id": string,"org_id"?: string,"profile_id": string,"question_id": string
                  }
                  Update: {
                    "answer"?: string,"event_id"?: string,"org_id"?: string,"profile_id"?: string,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_short_answers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_short_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_short_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_series_short_answers_question_fkey"
      columns: ["question_id","event_id","org_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id","event_id","org_id"]
    }
                  ]
                },"event_series_written_for": {
                  Row: {
                    "event_id": string,"group_id": string,"org_id": string,"profile_id": string,"writer_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "event_id": string,"group_id": string,"org_id"?: string,"profile_id": string,"writer_id": string
                  }
                  Update: {
                    "event_id"?: string,"group_id"?: string,"org_id"?: string,"profile_id"?: string,"writer_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_series_written_for_answer_fkey"
      columns: ["event_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "event_series_answers"
      referencedColumns: ["event_id","profile_id","org_id"]
    },{
      foreignKeyName: "event_series_written_for_event_fkey"
      columns: ["event_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "event_series_written_for_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_series_written_for_writer_fkey"
      columns: ["group_id","writer_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","profile_id","org_id"]
    }
                  ]
                },"event_short_answers": {
                  Row: {
                    "answer": string,"event_id": string,"from_series": boolean,"id": string,"occurrence_date": string,"org_id": string,"profile_id": string,"question_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": string,"event_id": string,"from_series"?: boolean,"id"?: string,"occurrence_date": string,"org_id"?: string,"profile_id": string,"question_id": string
                  }
                  Update: {
                    "answer"?: string,"event_id"?: string,"from_series"?: boolean,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string,"question_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_short_answers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_short_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_short_answers_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_short_answers_question_fkey"
      columns: ["question_id","event_id","org_id"]
isOneToOne: false
      referencedRelation: "event_questions"
      referencedColumns: ["id","event_id","org_id"]
    }
                  ]
                },"event_spot_notices": {
                  Row: {
                    "attempted_at": string | null,"claimed_at": string | null,"created_at": string,"emailed_at": string | null,"event_id": string,"id": string,"occurrence_date": string,"org_id": string,"profile_id": string,"recipient_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempted_at"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"emailed_at"?: string | null,"event_id": string,"id"?: string,"occurrence_date": string,"org_id"?: string,"profile_id": string,"recipient_id": string
                  }
                  Update: {
                    "attempted_at"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"emailed_at"?: string | null,"event_id"?: string,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"profile_id"?: string,"recipient_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "event_spot_notices_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_spot_notices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "event_spot_notices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_spot_notices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_spot_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "event_spot_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"events": {
                  Row: {
                    "accessibility": string | null,"allow_others": boolean,"ask_childcare": boolean,"ask_food_needs": boolean,"ask_head_counts": boolean,"calendar_event_location": boolean | null,"calendar_event_notes": boolean | null,"calendar_id": string | null,"calendar_meeting_details": boolean | null,"cancel_hidden": boolean,"cancel_placeholder": boolean,"chat_enabled": boolean,"contact_profile_id": string | null,"cover_photo_description": string | null,"cover_photo_shape": string | null,"cover_photo_url": string | null,"created_at": string,"created_by": string | null,"date_cancelled_at": string | null,"description": string | null,"end_time": string | null,"entrance": string | null,"event_cancel_shown_until": string | null,"event_cancelled_at": string | null,"group_id": string,"id": string,"is_cancelled": boolean,"is_rsvp_enabled": boolean,"location": string | null,"meeting_id": string | null,"meeting_lead_minutes": number,"meeting_passcode": string | null,"meeting_show_on_dashboard": boolean,"meeting_url": string | null,"members_add_items": boolean,"org_id": string,"others_limit": number,"parking": string | null,"recurrence_count": number | null,"recurrence_end_mode": string | null,"recurrence_frequency": string | null,"recurrence_interval": number,"recurrence_until": string | null,"reminder_days_before": number,"reply_by": string | null,"series_added_date": string | null,"series_home_date": string | null,"series_id": string | null,"series_occurrence_date": string | null,"series_slot": number | null,"series_step": number | null,"show_attendee_list": boolean,"show_maker_as_host": boolean,"spot_limit": number | null,"start_time": string,"title": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accessibility"?: string | null,"allow_others"?: boolean,"ask_childcare"?: boolean,"ask_food_needs"?: boolean,"ask_head_counts"?: boolean,"calendar_event_location"?: boolean | null,"calendar_event_notes"?: boolean | null,"calendar_id"?: string | null,"calendar_meeting_details"?: boolean | null,"cancel_hidden"?: boolean,"cancel_placeholder"?: boolean,"chat_enabled"?: boolean,"contact_profile_id"?: string | null,"cover_photo_description"?: string | null,"cover_photo_shape"?: string | null,"cover_photo_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"date_cancelled_at"?: string | null,"description"?: string | null,"end_time"?: string | null,"entrance"?: string | null,"event_cancel_shown_until"?: string | null,"event_cancelled_at"?: string | null,"group_id": string,"id"?: string,"is_cancelled"?: boolean,"is_rsvp_enabled"?: boolean,"location"?: string | null,"meeting_id"?: string | null,"meeting_lead_minutes"?: number,"meeting_passcode"?: string | null,"meeting_show_on_dashboard"?: boolean,"meeting_url"?: string | null,"members_add_items"?: boolean,"org_id"?: string,"others_limit"?: number,"parking"?: string | null,"recurrence_count"?: number | null,"recurrence_end_mode"?: string | null,"recurrence_frequency"?: string | null,"recurrence_interval"?: number,"recurrence_until"?: string | null,"reminder_days_before"?: number,"reply_by"?: string | null,"series_added_date"?: string | null,"series_home_date"?: string | null,"series_id"?: string | null,"series_occurrence_date"?: string | null,"series_slot"?: number | null,"series_step"?: number | null,"show_attendee_list"?: boolean,"show_maker_as_host"?: boolean,"spot_limit"?: number | null,"start_time": string,"title": string
                  }
                  Update: {
                    "accessibility"?: string | null,"allow_others"?: boolean,"ask_childcare"?: boolean,"ask_food_needs"?: boolean,"ask_head_counts"?: boolean,"calendar_event_location"?: boolean | null,"calendar_event_notes"?: boolean | null,"calendar_id"?: string | null,"calendar_meeting_details"?: boolean | null,"cancel_hidden"?: boolean,"cancel_placeholder"?: boolean,"chat_enabled"?: boolean,"contact_profile_id"?: string | null,"cover_photo_description"?: string | null,"cover_photo_shape"?: string | null,"cover_photo_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"date_cancelled_at"?: string | null,"description"?: string | null,"end_time"?: string | null,"entrance"?: string | null,"event_cancel_shown_until"?: string | null,"event_cancelled_at"?: string | null,"group_id"?: string,"id"?: string,"is_cancelled"?: boolean,"is_rsvp_enabled"?: boolean,"location"?: string | null,"meeting_id"?: string | null,"meeting_lead_minutes"?: number,"meeting_passcode"?: string | null,"meeting_show_on_dashboard"?: boolean,"meeting_url"?: string | null,"members_add_items"?: boolean,"org_id"?: string,"others_limit"?: number,"parking"?: string | null,"recurrence_count"?: number | null,"recurrence_end_mode"?: string | null,"recurrence_frequency"?: string | null,"recurrence_interval"?: number,"recurrence_until"?: string | null,"reminder_days_before"?: number,"reply_by"?: string | null,"series_added_date"?: string | null,"series_home_date"?: string | null,"series_id"?: string | null,"series_occurrence_date"?: string | null,"series_slot"?: number | null,"series_step"?: number | null,"show_attendee_list"?: boolean,"show_maker_as_host"?: boolean,"spot_limit"?: number | null,"start_time"?: string,"title"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_calendar_id_fkey"
      columns: ["calendar_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "event_calendars"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "events_contact_fkey"
      columns: ["contact_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "events_contact_fkey"
      columns: ["contact_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "events_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "events_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "events_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_series_id_fkey"
      columns: ["series_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id","group_id"]
    }
                  ]
                },"family_invites": {
                  Row: {
                    "accepted_at": string | null,"created_at": string,"created_by": string | null,"family_id": string,"family_member_id": string,"id": string,"invite_email": string,"org_id": string,"sent_at": string | null,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"family_id": string,"family_member_id": string,"id"?: string,"invite_email": string,"org_id"?: string,"sent_at"?: string | null,"token"?: string
                  }
                  Update: {
                    "accepted_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"family_id"?: string,"family_member_id"?: string,"id"?: string,"invite_email"?: string,"org_id"?: string,"sent_at"?: string | null,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_invites_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_invites_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_invites_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_invites_family_member_id_fkey"
      columns: ["family_member_id","org_id"]
isOneToOne: false
      referencedRelation: "family_members"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_invites_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"family_link_declines": {
                  Row: {
                    "asker_id": string,"created_at": string,"decliner_id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asker_id": string,"created_at"?: string,"decliner_id": string,"org_id"?: string
                  }
                  Update: {
                    "asker_id"?: string,"created_at"?: string,"decliner_id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_link_declines_asker_fkey"
      columns: ["asker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_declines_asker_fkey"
      columns: ["asker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_declines_decliner_fkey"
      columns: ["decliner_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_declines_decliner_fkey"
      columns: ["decliner_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_declines_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"family_link_notices": {
                  Row: {
                    "claimed_at": string | null,"created_at": string,"email_after": string | null,"id": string,"kind": string,"link_id": string | null,"org_id": string,"recipient_id": string,"request_id": string | null,"state": string,"subject_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"id"?: string,"kind": string,"link_id"?: string | null,"org_id"?: string,"recipient_id": string,"request_id"?: string | null,"state"?: string,"subject_id": string
                  }
                  Update: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"id"?: string,"kind"?: string,"link_id"?: string | null,"org_id"?: string,"recipient_id"?: string,"request_id"?: string | null,"state"?: string,"subject_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_link_notices_link_fkey"
      columns: ["link_id","org_id"]
isOneToOne: false
      referencedRelation: "family_links"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_notices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "family_link_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_notices_request_fkey"
      columns: ["request_id","org_id"]
isOneToOne: false
      referencedRelation: "family_link_requests"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_notices_subject_fkey"
      columns: ["subject_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_notices_subject_fkey"
      columns: ["subject_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"family_link_requests": {
                  Row: {
                    "asked_id": string,"asked_is": string,"asker_id": string,"created_at": string,"id": string,"org_id": string,"reach": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asked_id": string,"asked_is": string,"asker_id": string,"created_at"?: string,"id"?: string,"org_id"?: string,"reach"?: string
                  }
                  Update: {
                    "asked_id"?: string,"asked_is"?: string,"asker_id"?: string,"created_at"?: string,"id"?: string,"org_id"?: string,"reach"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_link_requests_asked_fkey"
      columns: ["asked_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_requests_asked_fkey"
      columns: ["asked_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_requests_asker_fkey"
      columns: ["asker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_requests_asker_fkey"
      columns: ["asker_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_link_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"family_links": {
                  Row: {
                    "child_id": string,"created_at": string,"id": string,"org_id": string,"parent_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "child_id": string,"created_at"?: string,"id"?: string,"org_id"?: string,"parent_id": string
                  }
                  Update: {
                    "child_id"?: string,"created_at"?: string,"id"?: string,"org_id"?: string,"parent_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_links_child_fkey"
      columns: ["child_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_links_child_fkey"
      columns: ["child_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_links_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "family_links_parent_fkey"
      columns: ["parent_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_links_parent_fkey"
      columns: ["parent_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"family_members": {
                  Row: {
                    "avatar_url": string | null,"birth_day": number | null,"birth_month": number | null,"birth_year": number | null,"claimed_profile_id": string | null,"created_at": string,"family_id": string,"first_name": string,"graduation_year": number | null,"id": string,"is_class_member": boolean,"last_name": string | null,"listed_as_adult": boolean,"org_id": string,"preferred_name": string | null,"relationship": string,"setup_key": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"birth_day"?: number | null,"birth_month"?: number | null,"birth_year"?: number | null,"claimed_profile_id"?: string | null,"created_at"?: string,"family_id": string,"first_name": string,"graduation_year"?: number | null,"id"?: string,"is_class_member"?: boolean,"last_name"?: string | null,"listed_as_adult"?: boolean,"org_id"?: string,"preferred_name"?: string | null,"relationship": string,"setup_key"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "avatar_url"?: string | null,"birth_day"?: number | null,"birth_month"?: number | null,"birth_year"?: number | null,"claimed_profile_id"?: string | null,"created_at"?: string,"family_id"?: string,"first_name"?: string,"graduation_year"?: number | null,"id"?: string,"is_class_member"?: boolean,"last_name"?: string | null,"listed_as_adult"?: boolean,"org_id"?: string,"preferred_name"?: string | null,"relationship"?: string,"setup_key"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_members_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_members_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_members_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"family_units": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"anniversary": string | null,"anniversary_day": number | null,"anniversary_month": number | null,"anniversary_year": number | null,"city": string | null,"created_at": string,"family_name": string,"id": string,"org_id": string,"phone_home": string | null,"phone_profile_id": string | null,"photo_url": string | null,"postal_code": string | null,"state": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"anniversary_day"?: number | null,"anniversary_month"?: number | null,"anniversary_year"?: number | null,"city"?: string | null,"created_at"?: string,"family_name": string,"id"?: string,"org_id"?: string,"phone_home"?: string | null,"phone_profile_id"?: string | null,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"anniversary_day"?: number | null,"anniversary_month"?: number | null,"anniversary_year"?: number | null,"city"?: string | null,"created_at"?: string,"family_name"?: string,"id"?: string,"org_id"?: string,"phone_home"?: string | null,"phone_profile_id"?: string | null,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "family_units_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "family_units_phone_profile_id_fkey"
      columns: ["phone_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_units_phone_profile_id_fkey"
      columns: ["phone_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"feedback": {
                  Row: {
                    "created_at": string,"id": string,"message": string,"org_id": string,"profile_id": string | null,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"message": string,"org_id"?: string,"profile_id"?: string | null,"type": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"message"?: string,"org_id"?: string,"profile_id"?: string | null,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "feedback_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "feedback_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "feedback_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"giving_fund_methods": {
                  Row: {
                    "custom_handle": string,"display_order": number,"fund_id": string,"group_id": string,"method": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "custom_handle": string,"display_order"?: number,"fund_id": string,"group_id": string,"method": string,"org_id"?: string
                  }
                  Update: {
                    "custom_handle"?: string,"display_order"?: number,"fund_id"?: string,"group_id"?: string,"method"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "giving_fund_methods_fund_id_fkey"
      columns: ["fund_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "giving_funds"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "giving_fund_methods_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_fund_methods_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"giving_funds": {
                  Row: {
                    "co_steward_id": string | null,"created_at": string,"created_by": string | null,"description": string | null,"display_order": number,"group_id": string,"id": string,"is_active": boolean,"name": string,"needs_review": boolean,"org_id": string,"retire_on": string | null,"steward_id": string | null,"steward_role": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "co_steward_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"display_order"?: number,"group_id": string,"id"?: string,"is_active"?: boolean,"name": string,"needs_review"?: boolean,"org_id"?: string,"retire_on"?: string | null,"steward_id"?: string | null,"steward_role"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "co_steward_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"display_order"?: number,"group_id"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"needs_review"?: boolean,"org_id"?: string,"retire_on"?: string | null,"steward_id"?: string | null,"steward_role"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "giving_funds_co_steward_id_fkey"
      columns: ["co_steward_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_co_steward_id_fkey"
      columns: ["co_steward_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "giving_funds_steward_id_fkey"
      columns: ["steward_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "giving_funds_steward_id_fkey"
      columns: ["steward_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"group_invite_uses": {
                  Row: {
                    "access_request_id": string | null,"email": string | null,"group_id": string,"id": string,"invite_id": string,"org_id": string,"outcome": string,"profile_id": string | null,"used_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_request_id"?: string | null,"email"?: string | null,"group_id": string,"id"?: string,"invite_id": string,"org_id"?: string,"outcome": string,"profile_id"?: string | null,"used_at"?: string
                  }
                  Update: {
                    "access_request_id"?: string | null,"email"?: string | null,"group_id"?: string,"id"?: string,"invite_id"?: string,"org_id"?: string,"outcome"?: string,"profile_id"?: string | null,"used_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_invite_uses_access_request_id_fkey"
      columns: ["access_request_id","org_id"]
isOneToOne: false
      referencedRelation: "access_requests"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_invite_uses_invite_id_fkey"
      columns: ["invite_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "group_invites"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "group_invite_uses_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_invite_uses_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_invite_uses_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"group_invites": {
                  Row: {
                    "created_at": string,"created_by": string | null,"expires_at": string | null,"group_id": string,"id": string,"max_uses": number | null,"org_id": string,"requires_approval": boolean,"revoked_at": string | null,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"expires_at"?: string | null,"group_id": string,"id"?: string,"max_uses"?: number | null,"org_id"?: string,"requires_approval"?: boolean,"revoked_at"?: string | null,"token"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"expires_at"?: string | null,"group_id"?: string,"id"?: string,"max_uses"?: number | null,"org_id"?: string,"requires_approval"?: boolean,"revoked_at"?: string | null,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_invites_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_invites_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"group_join_requests": {
                  Row: {
                    "created_at": string,"group_id": string,"group_invite_id": string | null,"id": string,"org_id": string,"profile_id": string,"reviewed_at": string | null,"reviewed_by": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"group_invite_id"?: string | null,"id"?: string,"org_id"?: string,"profile_id": string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"group_invite_id"?: string | null,"id"?: string,"org_id"?: string,"profile_id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_join_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_join_requests_group_invite_id_fkey"
      columns: ["group_invite_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "group_invites"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "group_join_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_join_requests_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_join_requests_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"group_labels": {
                  Row: {
                    "color": string | null,"created_at": string,"group_id": string,"id": string,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string | null,"created_at"?: string,"group_id": string,"id"?: string,"name": string,"org_id"?: string
                  }
                  Update: {
                    "color"?: string | null,"created_at"?: string,"group_id"?: string,"id"?: string,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_labels_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_labels_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_labels": {
                  Row: {
                    "applied_at": string,"applied_by": string | null,"group_id": string,"group_member_id": string,"label_id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applied_at"?: string,"applied_by"?: string | null,"group_id": string,"group_member_id": string,"label_id": string,"org_id"?: string
                  }
                  Update: {
                    "applied_at"?: string,"applied_by"?: string | null,"group_id"?: string,"group_member_id"?: string,"label_id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_labels_label_fkey"
      columns: ["label_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "group_labels"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "group_member_labels_member_fkey"
      columns: ["group_member_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "group_member_labels_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_permissions": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"group_id": string,"org_id": string,"permission": Database["public"]['Enums']["group_permission"],"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"group_id": string,"org_id"?: string,"permission": Database["public"]['Enums']["group_permission"],"profile_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"group_id"?: string,"org_id"?: string,"permission"?: Database["public"]['Enums']["group_permission"],"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_permissions_member_fkey"
      columns: ["group_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","profile_id","org_id"]
    },{
      foreignKeyName: "group_member_permissions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_since": {
                  Row: {
                    "changed_at": string,"changed_by": string | null,"group_id": string,"group_member_id": string,"org_id": string,"origin": string,"since_day": number | null,"since_month": number | null,"since_year": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "changed_at"?: string,"changed_by"?: string | null,"group_id": string,"group_member_id": string,"org_id"?: string,"origin": string,"since_day"?: number | null,"since_month"?: number | null,"since_year"?: number | null
                  }
                  Update: {
                    "changed_at"?: string,"changed_by"?: string | null,"group_id"?: string,"group_member_id"?: string,"org_id"?: string,"origin"?: string,"since_day"?: number | null,"since_month"?: number | null,"since_year"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_since_changed_by_fkey"
      columns: ["changed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_member_since_changed_by_fkey"
      columns: ["changed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_member_since_member_fkey"
      columns: ["group_member_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "group_member_since_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"group_members": {
                  Row: {
                    "added_by": string | null,"group_id": string,"id": string,"joined_at": string,"org_id": string,"profile_id": string,"role": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"group_id": string,"id"?: string,"joined_at"?: string,"org_id"?: string,"profile_id": string,"role"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"group_id"?: string,"id"?: string,"joined_at"?: string,"org_id"?: string,"profile_id"?: string,"role"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_members_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_members_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_members_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"group_requests": {
                  Row: {
                    "created_at": string,"description": string | null,"group_id": string | null,"id": string,"name": string,"org_id": string,"requested_by": string,"reviewed_at": string | null,"reviewed_by": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"group_id"?: string | null,"id"?: string,"name": string,"org_id"?: string,"requested_by": string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"group_id"?: string | null,"id"?: string,"name"?: string,"org_id"?: string,"requested_by"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_requests_requested_by_fkey"
      columns: ["requested_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_requests_requested_by_fkey"
      columns: ["requested_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"group_settings": {
                  Row: {
                    "calendar_event_location": boolean,"calendar_event_notes": boolean,"calendar_meeting_details": boolean,"chat_enabled": boolean,"event_reminder_default_days": number,"event_reminders_enabled": boolean,"group_id": string,"org_id": string,"prayer_team_id": string | null,"serving_link_mode": string | null,"supper_about_hosting": string | null,"supper_club_enabled": boolean,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "calendar_event_location"?: boolean,"calendar_event_notes"?: boolean,"calendar_meeting_details"?: boolean,"chat_enabled"?: boolean,"event_reminder_default_days"?: number,"event_reminders_enabled"?: boolean,"group_id": string,"org_id"?: string,"prayer_team_id"?: string | null,"serving_link_mode"?: string | null,"supper_about_hosting"?: string | null,"supper_club_enabled"?: boolean,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "calendar_event_location"?: boolean,"calendar_event_notes"?: boolean,"calendar_meeting_details"?: boolean,"chat_enabled"?: boolean,"event_reminder_default_days"?: number,"event_reminders_enabled"?: boolean,"group_id"?: string,"org_id"?: string,"prayer_team_id"?: string | null,"serving_link_mode"?: string | null,"supper_about_hosting"?: string | null,"supper_club_enabled"?: boolean,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_settings_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "group_settings_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_settings_prayer_team_fkey"
      columns: ["prayer_team_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"groups": {
                  Row: {
                    "created_at": string,"created_by": string | null,"description": string | null,"id": string,"is_private": boolean,"join_policy": string,"name": string,"org_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"is_private"?: boolean,"join_policy"?: string,"name": string,"org_id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"is_private"?: boolean,"join_policy"?: string,"name"?: string,"org_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "groups_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"key_packages": {
                  Row: {
                    "claimed_at": string | null,"claimed_by": string | null,"claimed_for_conversation": string | null,"created_at": string,"device_id": string,"id": string,"key_package": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"claimed_by"?: string | null,"claimed_for_conversation"?: string | null,"created_at"?: string,"device_id": string,"id"?: string,"key_package": string,"org_id"?: string
                  }
                  Update: {
                    "claimed_at"?: string | null,"claimed_by"?: string | null,"claimed_for_conversation"?: string | null,"created_at"?: string,"device_id"?: string,"id"?: string,"key_package"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "key_packages_claimed_by_fkey"
      columns: ["claimed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "key_packages_claimed_by_fkey"
      columns: ["claimed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "key_packages_device_fkey"
      columns: ["device_id","org_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "key_packages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lecture_series": {
                  Row: {
                    "created_at": string,"group_id": string,"id": string,"is_archived": boolean,"name": string,"org_id": string,"teacher": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"id"?: string,"is_archived"?: boolean,"name": string,"org_id"?: string,"teacher"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"id"?: string,"is_archived"?: boolean,"name"?: string,"org_id"?: string,"teacher"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lecture_series_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "lecture_series_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"lectures": {
                  Row: {
                    "created_at": string,"created_by": string | null,"description": string | null,"group_id": string,"id": string,"lecture_date": string | null,"org_id": string,"scripture_reference": string | null,"series_id": string | null,"summary": string | null,"title": string,"video_url": string,"week_number": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string | null,"group_id": string,"id"?: string,"lecture_date"?: string | null,"org_id"?: string,"scripture_reference"?: string | null,"series_id"?: string | null,"summary"?: string | null,"title": string,"video_url": string,"week_number"?: number | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string | null,"group_id"?: string,"id"?: string,"lecture_date"?: string | null,"org_id"?: string,"scripture_reference"?: string | null,"series_id"?: string | null,"summary"?: string | null,"title"?: string,"video_url"?: string,"week_number"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "lectures_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "lectures_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "lectures_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "lectures_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "lectures_series_id_fkey"
      columns: ["series_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "lecture_series"
      referencedColumns: ["id","org_id","group_id"]
    }
                  ]
                },"member_account_requests": {
                  Row: {
                    "account_id": string | null,"armed_at": string | null,"claim_id": string | null,"claimed_at": string | null,"created_at": string,"created_by": string | null,"email": string | null,"expires_at": string,"group_id": string,"id": string,"kind": string,"member_id": string,"org_id": string,"token_hash": string,"used_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"armed_at"?: string | null,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"expires_at": string,"group_id": string,"id"?: string,"kind": string,"member_id": string,"org_id"?: string,"token_hash": string,"used_at"?: string | null
                  }
                  Update: {
                    "account_id"?: string | null,"armed_at"?: string | null,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"email"?: string | null,"expires_at"?: string,"group_id"?: string,"id"?: string,"kind"?: string,"member_id"?: string,"org_id"?: string,"token_hash"?: string,"used_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_account_requests_account_id_fkey"
      columns: ["account_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_account_id_fkey"
      columns: ["account_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_member_id_fkey"
      columns: ["member_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_member_id_fkey"
      columns: ["member_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_account_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"member_without_account_adds": {
                  Row: {
                    "created_at": string,"created_by": string,"first_name": string,"group_id": string,"id": string,"last_name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"first_name": string,"group_id": string,"id"?: string,"last_name": string,"org_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"first_name"?: string,"group_id"?: string,"id"?: string,"last_name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "member_without_account_adds_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_without_account_adds_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_without_account_adds_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "member_without_account_adds_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"message_removals": {
                  Row: {
                    "conversation_id": string,"id": string,"message_id": string,"org_id": string,"removed_at": string,"removed_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id": string,"id"?: string,"message_id": string,"org_id"?: string,"removed_at"?: string,"removed_by"?: string | null
                  }
                  Update: {
                    "conversation_id"?: string,"id"?: string,"message_id"?: string,"org_id"?: string,"removed_at"?: string,"removed_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_removals_message_fkey"
      columns: ["message_id","conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "mls_messages"
      referencedColumns: ["id","conversation_id","org_id"]
    },{
      foreignKeyName: "message_removals_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "message_removals_removed_by_fkey"
      columns: ["removed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "message_removals_removed_by_fkey"
      columns: ["removed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"messages_backup_passkeys": {
                  Row: {
                    "created_at": string,"key_id": string,"org_id": string,"passkey_id": string,"profile_id": string,"sealed_key": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"key_id": string,"org_id"?: string,"passkey_id": string,"profile_id": string,"sealed_key": string
                  }
                  Update: {
                    "created_at"?: string,"key_id"?: string,"org_id"?: string,"passkey_id"?: string,"profile_id"?: string,"sealed_key"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_backup_passkeys_backup_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "messages_backups"
      referencedColumns: ["profile_id","org_id"]
    },{
      foreignKeyName: "messages_backup_passkeys_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"messages_backup_tries": {
                  Row: {
                    "id": string,"org_id": string,"profile_id": string,"tried_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"org_id"?: string,"profile_id": string,"tried_at"?: string
                  }
                  Update: {
                    "id"?: string,"org_id"?: string,"profile_id"?: string,"tried_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_backup_tries_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_backup_tries_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "messages_backup_tries_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"messages_backups": {
                  Row: {
                    "ciphertext": string,"key_id": string,"org_id": string,"passkey_id": string | null,"passkey_sealed_key": string | null,"profile_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ciphertext": string,"key_id": string,"org_id"?: string,"passkey_id"?: string | null,"passkey_sealed_key"?: string | null,"profile_id": string,"updated_at"?: string
                  }
                  Update: {
                    "ciphertext"?: string,"key_id"?: string,"org_id"?: string,"passkey_id"?: string | null,"passkey_sealed_key"?: string | null,"profile_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_backups_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "messages_backups_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "messages_backups_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: true
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"mls_message_senders": {
                  Row: {
                    "conversation_id": string,"message_id": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id": string,"message_id": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "conversation_id"?: string,"message_id"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "mls_message_senders_message_fkey"
      columns: ["message_id","conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "mls_messages"
      referencedColumns: ["id","conversation_id","org_id"]
    },{
      foreignKeyName: "mls_message_senders_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "mls_message_senders_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "mls_message_senders_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"mls_messages": {
                  Row: {
                    "ciphertext": string,"content_type": string,"conversation_id": string,"created_at": string,"epoch": number,"id": string,"notify": boolean,"org_id": string,"recipient_device_id": string | null,"sender_device_id": string | null,"seq": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ciphertext": string,"content_type": string,"conversation_id": string,"created_at"?: string,"epoch": number,"id"?: string,"notify"?: boolean,"org_id"?: string,"recipient_device_id"?: string | null,"sender_device_id"?: string | null,"seq": number
                  }
                  Update: {
                    "ciphertext"?: string,"content_type"?: string,"conversation_id"?: string,"created_at"?: string,"epoch"?: number,"id"?: string,"notify"?: boolean,"org_id"?: string,"recipient_device_id"?: string | null,"sender_device_id"?: string | null,"seq"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "mls_messages_conversation_fkey"
      columns: ["conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "mls_messages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "mls_messages_recipient_device_fkey"
      columns: ["recipient_device_id","org_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "mls_messages_sender_device_fkey"
      columns: ["sender_device_id","org_id"]
isOneToOne: false
      referencedRelation: "devices"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"notification_choices": {
                  Row: {
                    "email_answers": boolean,"email_changes": boolean,"email_family_requests": boolean,"email_host_messages": boolean,"email_item_assignments": boolean,"email_new_events": boolean,"email_reminders": boolean,"email_requests": boolean,"email_team_requests": boolean,"org_id": string,"profile_id": string,"push_announcements": boolean,"push_answers": boolean,"push_changes": boolean,"push_family_requests": boolean,"push_host_messages": boolean,"push_item_assignments": boolean,"push_new_events": boolean,"push_reminders": boolean,"push_requests": boolean,"push_serving": boolean,"push_supper_club": boolean,"push_team_requests": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "email_answers"?: boolean,"email_changes"?: boolean,"email_family_requests"?: boolean,"email_host_messages"?: boolean,"email_item_assignments"?: boolean,"email_new_events"?: boolean,"email_reminders"?: boolean,"email_requests"?: boolean,"email_team_requests"?: boolean,"org_id"?: string,"profile_id": string,"push_announcements"?: boolean,"push_answers"?: boolean,"push_changes"?: boolean,"push_family_requests"?: boolean,"push_host_messages"?: boolean,"push_item_assignments"?: boolean,"push_new_events"?: boolean,"push_reminders"?: boolean,"push_requests"?: boolean,"push_serving"?: boolean,"push_supper_club"?: boolean,"push_team_requests"?: boolean
                  }
                  Update: {
                    "email_answers"?: boolean,"email_changes"?: boolean,"email_family_requests"?: boolean,"email_host_messages"?: boolean,"email_item_assignments"?: boolean,"email_new_events"?: boolean,"email_reminders"?: boolean,"email_requests"?: boolean,"email_team_requests"?: boolean,"org_id"?: string,"profile_id"?: string,"push_announcements"?: boolean,"push_answers"?: boolean,"push_changes"?: boolean,"push_family_requests"?: boolean,"push_host_messages"?: boolean,"push_item_assignments"?: boolean,"push_new_events"?: boolean,"push_reminders"?: boolean,"push_requests"?: boolean,"push_serving"?: boolean,"push_supper_club"?: boolean,"push_team_requests"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_choices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notification_choices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "notification_choices_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"org_domain_worker_events": {
                  Row: {
                    "acknowledged_at": string | null,"created_at": string,"detail": string | null,"domain": string,"event": string,"id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string | null,"created_at"?: string,"detail"?: string | null,"domain": string,"event": string,"id"?: string,"org_id"?: string
                  }
                  Update: {
                    "acknowledged_at"?: string | null,"created_at"?: string,"detail"?: string | null,"domain"?: string,"event"?: string,"id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_domain_worker_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_domains": {
                  Row: {
                    "attach_claim_token": string | null,"attach_claimed_at": string | null,"attached_at": string | null,"created_at": string,"domain": string,"id": string,"last_checked_at": string | null,"org_id": string,"status": Database["public"]['Enums']["org_domain_status"],"verification_token": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attach_claim_token"?: string | null,"attach_claimed_at"?: string | null,"attached_at"?: string | null,"created_at"?: string,"domain": string,"id"?: string,"last_checked_at"?: string | null,"org_id"?: string,"status"?: Database["public"]['Enums']["org_domain_status"],"verification_token"?: string,"verified_at"?: string | null
                  }
                  Update: {
                    "attach_claim_token"?: string | null,"attach_claimed_at"?: string | null,"attached_at"?: string | null,"created_at"?: string,"domain"?: string,"id"?: string,"last_checked_at"?: string | null,"org_id"?: string,"status"?: Database["public"]['Enums']["org_domain_status"],"verification_token"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_domains_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_email_domains": {
                  Row: {
                    "cleanup_failed_at": string | null,"created_at": string,"dns_records": NonNullable<Json>,"domain": string,"id": string,"last_checked_at": string | null,"org_id": string,"resend_domain_id": string | null,"status": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cleanup_failed_at"?: string | null,"created_at"?: string,"dns_records"?: NonNullable<Json>,"domain": string,"id"?: string,"last_checked_at"?: string | null,"org_id"?: string,"resend_domain_id"?: string | null,"status"?: string,"verified_at"?: string | null
                  }
                  Update: {
                    "cleanup_failed_at"?: string | null,"created_at"?: string,"dns_records"?: NonNullable<Json>,"domain"?: string,"id"?: string,"last_checked_at"?: string | null,"org_id"?: string,"resend_domain_id"?: string | null,"status"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_email_domains_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_email_limits": {
                  Row: {
                    "daily_cap": number,"org_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "daily_cap"?: number,"org_id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "daily_cap"?: number,"org_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_email_limits_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"org_email_usage": {
                  Row: {
                    "org_id": string,"sent_count": number,"usage_date": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id"?: string,"sent_count"?: number,"usage_date"?: string
                  }
                  Update: {
                    "org_id"?: string,"sent_count"?: number,"usage_date"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_email_usage_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "branding": NonNullable<Json>,"created_at": string,"custom_email_domain_enabled": boolean,"directory_visibility": string,"group_creation_policy": string,"group_discovery": boolean,"id": string,"invite_link_policy": string,"messages_enabled": boolean,"name": string,"prayer_request_retention_months": number | null,"status": Database["public"]['Enums']["org_status"],"timezone": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branding"?: NonNullable<Json>,"created_at"?: string,"custom_email_domain_enabled"?: boolean,"directory_visibility"?: string,"group_creation_policy"?: string,"group_discovery"?: boolean,"id"?: string,"invite_link_policy"?: string,"messages_enabled"?: boolean,"name": string,"prayer_request_retention_months"?: number | null,"status"?: Database["public"]['Enums']["org_status"],"timezone"?: string
                  }
                  Update: {
                    "branding"?: NonNullable<Json>,"created_at"?: string,"custom_email_domain_enabled"?: boolean,"directory_visibility"?: string,"group_creation_policy"?: string,"group_discovery"?: boolean,"id"?: string,"invite_link_policy"?: string,"messages_enabled"?: boolean,"name"?: string,"prayer_request_retention_months"?: number | null,"status"?: Database["public"]['Enums']["org_status"],"timezone"?: string
                  }
                  Relationships: [
                    
                  ]
                },"platform_admins": {
                  Row: {
                    "created_at": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"profile_id": string
                  }
                  Update: {
                    "created_at"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"prayer_comments": {
                  Row: {
                    "body_ciphertext": string,"created_at": string,"hide_name": boolean,"id": string,"only_asker": boolean,"org_id": string,"request_id": string,"writer_hash": string | null,"writer_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body_ciphertext": string,"created_at"?: string,"hide_name"?: boolean,"id": string,"only_asker"?: boolean,"org_id"?: string,"request_id": string,"writer_hash"?: string | null,"writer_id"?: string | null
                  }
                  Update: {
                    "body_ciphertext"?: string,"created_at"?: string,"hide_name"?: boolean,"id"?: string,"only_asker"?: boolean,"org_id"?: string,"request_id"?: string,"writer_hash"?: string | null,"writer_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "prayer_comments_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "prayer_comments_request_id_fkey"
      columns: ["request_id","org_id"]
isOneToOne: false
      referencedRelation: "prayer_requests"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_comments_request_id_fkey"
      columns: ["request_id","org_id"]
isOneToOne: false
      referencedRelation: "prayer_wall"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_comments_writer_id_fkey"
      columns: ["writer_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_comments_writer_id_fkey"
      columns: ["writer_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"prayer_requests": {
                  Row: {
                    "audience": Database["public"]['Enums']["prayer_audience"],"author_hash": string | null,"author_id": string | null,"body": string | null,"body_ciphertext": string | null,"created_at": string,"group_id": string,"id": string,"is_anonymous": boolean,"is_answered": boolean,"org_id": string,"prayer_team_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "audience"?: Database["public"]['Enums']["prayer_audience"],"author_hash"?: string | null,"author_id"?: string | null,"body"?: string | null,"body_ciphertext"?: string | null,"created_at"?: string,"group_id": string,"id"?: string,"is_anonymous"?: boolean,"is_answered"?: boolean,"org_id"?: string,"prayer_team_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "audience"?: Database["public"]['Enums']["prayer_audience"],"author_hash"?: string | null,"author_id"?: string | null,"body"?: string | null,"body_ciphertext"?: string | null,"created_at"?: string,"group_id"?: string,"id"?: string,"is_anonymous"?: boolean,"is_answered"?: boolean,"org_id"?: string,"prayer_team_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "prayer_requests_author_id_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_requests_author_id_fkey"
      columns: ["author_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "prayer_requests_prayer_team_fkey"
      columns: ["prayer_team_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"prayer_responses": {
                  Row: {
                    "created_at": string,"group_id": string,"org_id": string,"profile_id": string,"request_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"org_id"?: string,"profile_id": string,"request_id": string
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"org_id"?: string,"profile_id"?: string,"request_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "prayer_responses_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_responses_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "prayer_responses_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_responses_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_responses_request_id_fkey"
      columns: ["request_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "prayer_requests"
      referencedColumns: ["id","org_id","group_id"]
    },{
      foreignKeyName: "prayer_responses_request_id_fkey"
      columns: ["request_id","org_id","group_id"]
isOneToOne: false
      referencedRelation: "prayer_wall"
      referencedColumns: ["id","org_id","group_id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"anniversary": string | null,"approved_at": string | null,"approved_by": string | null,"avatar_url": string | null,"bio": string | null,"birth_day": number | null,"birth_month": number | null,"birth_year": number | null,"city": string | null,"created_at": string | null,"email": string | null,"email_announcements": boolean,"email_event_reminders": boolean,"email_group_announcements": boolean,"email_supper_club": boolean,"employer": string | null,"family_id": string | null,"first_name": string | null,"gender": string | null,"has_login": boolean,"hide_email": boolean,"id": string,"is_unlisted": boolean,"last_name": string | null,"occupation": string | null,"org_id": string,"phone": string | null,"phone_home": string | null,"phone_mobile": string | null,"phone_work": string | null,"phonetic_first_name": string | null,"phonetic_last_name": string | null,"postal_code": string | null,"preferred_name": string | null,"relationship": string,"role": string,"setup_completed": boolean,"social_profiles": Json | null,"state": string | null,"suffix": string | null,"title": string | null,"updated_at": string,"website_kind": string | null,"website_url": string | null,"work_email": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"avatar_url"?: string | null,"bio"?: string | null,"birth_day"?: number | null,"birth_month"?: number | null,"birth_year"?: number | null,"city"?: string | null,"created_at"?: string | null,"email"?: string | null,"email_announcements"?: boolean,"email_event_reminders"?: boolean,"email_group_announcements"?: boolean,"email_supper_club"?: boolean,"employer"?: string | null,"family_id"?: string | null,"first_name"?: string | null,"gender"?: string | null,"has_login"?: boolean,"hide_email"?: boolean,"id": string,"is_unlisted"?: boolean,"last_name"?: string | null,"occupation"?: string | null,"org_id"?: string,"phone"?: string | null,"phone_home"?: string | null,"phone_mobile"?: string | null,"phone_work"?: string | null,"phonetic_first_name"?: string | null,"phonetic_last_name"?: string | null,"postal_code"?: string | null,"preferred_name"?: string | null,"relationship"?: string,"role"?: string,"setup_completed"?: boolean,"social_profiles"?: Json | null,"state"?: string | null,"suffix"?: string | null,"title"?: string | null,"updated_at"?: string,"website_kind"?: string | null,"website_url"?: string | null,"work_email"?: string | null
                  }
                  Update: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"approved_at"?: string | null,"approved_by"?: string | null,"avatar_url"?: string | null,"bio"?: string | null,"birth_day"?: number | null,"birth_month"?: number | null,"birth_year"?: number | null,"city"?: string | null,"created_at"?: string | null,"email"?: string | null,"email_announcements"?: boolean,"email_event_reminders"?: boolean,"email_group_announcements"?: boolean,"email_supper_club"?: boolean,"employer"?: string | null,"family_id"?: string | null,"first_name"?: string | null,"gender"?: string | null,"has_login"?: boolean,"hide_email"?: boolean,"id"?: string,"is_unlisted"?: boolean,"last_name"?: string | null,"occupation"?: string | null,"org_id"?: string,"phone"?: string | null,"phone_home"?: string | null,"phone_mobile"?: string | null,"phone_work"?: string | null,"phonetic_first_name"?: string | null,"phonetic_last_name"?: string | null,"postal_code"?: string | null,"preferred_name"?: string | null,"relationship"?: string,"role"?: string,"setup_completed"?: boolean,"social_profiles"?: Json | null,"state"?: string | null,"suffix"?: string | null,"title"?: string | null,"updated_at"?: string,"website_kind"?: string | null,"website_url"?: string | null,"work_email"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"push_devices": {
                  Row: {
                    "announcements": boolean,"created_at": string,"event_reminders": boolean,"expo_push_token": string,"id": string,"is_paused": boolean,"last_seen_at": string,"messages": boolean,"org_id": string,"platform": string,"profile_id": string,"session_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "announcements"?: boolean,"created_at"?: string,"event_reminders"?: boolean,"expo_push_token": string,"id"?: string,"is_paused"?: boolean,"last_seen_at"?: string,"messages"?: boolean,"org_id"?: string,"platform": string,"profile_id": string,"session_id"?: string | null
                  }
                  Update: {
                    "announcements"?: boolean,"created_at"?: string,"event_reminders"?: boolean,"expo_push_token"?: string,"id"?: string,"is_paused"?: boolean,"last_seen_at"?: string,"messages"?: boolean,"org_id"?: string,"platform"?: string,"profile_id"?: string,"session_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_devices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "push_devices_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "push_devices_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"queued_emails": {
                  Row: {
                    "announcement_id": string | null,"answer_notice_id": string | null,"attempts": number,"claimed_at": string | null,"created_at": string,"event_about": (string)[] | null,"event_date": string | null,"event_id": string | null,"event_message": string | null,"expires_at": string,"id": string,"idempotency_key": string,"org_id": string,"payload": NonNullable<Json>,"profile_id": string | null,"send_after": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_id"?: string | null,"answer_notice_id"?: string | null,"attempts"?: number,"claimed_at"?: string | null,"created_at"?: string,"event_about"?: (string)[] | null,"event_date"?: string | null,"event_id"?: string | null,"event_message"?: string | null,"expires_at": string,"id"?: string,"idempotency_key": string,"org_id"?: string,"payload": NonNullable<Json>,"profile_id"?: string | null,"send_after"?: string
                  }
                  Update: {
                    "announcement_id"?: string | null,"answer_notice_id"?: string | null,"attempts"?: number,"claimed_at"?: string | null,"created_at"?: string,"event_about"?: (string)[] | null,"event_date"?: string | null,"event_id"?: string | null,"event_message"?: string | null,"expires_at"?: string,"id"?: string,"idempotency_key"?: string,"org_id"?: string,"payload"?: NonNullable<Json>,"profile_id"?: string | null,"send_after"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "queued_emails_announcement_fkey"
      columns: ["announcement_id","org_id"]
isOneToOne: false
      referencedRelation: "announcements"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "queued_emails_event_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "queued_emails_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "queued_emails_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "queued_emails_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_child_suggestions": {
                  Row: {
                    "birth_day": number | null,"birth_month": number | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"external_person_id": string,"family_id": string,"family_member_id": string | null,"first_name": string | null,"graduation_year": number | null,"id": string,"last_name": string | null,"org_id": string,"photo": string | null,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "birth_day"?: number | null,"birth_month"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"external_person_id": string,"family_id": string,"family_member_id"?: string | null,"first_name"?: string | null,"graduation_year"?: number | null,"id"?: string,"last_name"?: string | null,"org_id"?: string,"photo"?: string | null,"state"?: string,"updated_at"?: string
                  }
                  Update: {
                    "birth_day"?: number | null,"birth_month"?: number | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"external_person_id"?: string,"family_id"?: string,"family_member_id"?: string | null,"first_name"?: string | null,"graduation_year"?: number | null,"id"?: string,"last_name"?: string | null,"org_id"?: string,"photo"?: string | null,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_child_suggestions_decided_by_fkey"
      columns: ["decided_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_child_suggestions_decided_by_fkey"
      columns: ["decided_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_child_suggestions_link_fkey"
      columns: ["org_id","family_id"]
isOneToOne: false
      referencedRelation: "records_household_links"
      referencedColumns: ["org_id","family_id"]
    },{
      foreignKeyName: "records_child_suggestions_member_fkey"
      columns: ["family_member_id","org_id"]
isOneToOne: false
      referencedRelation: "family_members"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_connections": {
                  Row: {
                    "base_url": string,"connected_at": string,"connected_by": string | null,"connection_id": string,"key_ciphertext": string,"key_hint": string,"org_id": string,"provider": string
                  }
                  ComputedFields: never
                  Insert: {
                    "base_url": string,"connected_at"?: string,"connected_by"?: string | null,"connection_id"?: string,"key_ciphertext": string,"key_hint": string,"org_id"?: string,"provider": string
                  }
                  Update: {
                    "base_url"?: string,"connected_at"?: string,"connected_by"?: string | null,"connection_id"?: string,"key_ciphertext"?: string,"key_hint"?: string,"org_id"?: string,"provider"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_connections_connected_by_fkey"
      columns: ["connected_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_connections_connected_by_fkey"
      columns: ["connected_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_connections_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"records_field_settings": {
                  Row: {
                    "field": string,"mode": string,"org_id": string,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "field": string,"mode": string,"org_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "field"?: string,"mode"?: string,"org_id"?: string,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_field_settings_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "records_field_settings_updated_by_fkey"
      columns: ["updated_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_field_settings_updated_by_fkey"
      columns: ["updated_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_field_values": {
                  Row: {
                    "church_value": NonNullable<Json>,"field": string,"org_id": string,"profile_id": string,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "church_value"?: NonNullable<Json>,"field": string,"org_id"?: string,"profile_id": string,"state": string,"updated_at"?: string
                  }
                  Update: {
                    "church_value"?: NonNullable<Json>,"field"?: string,"org_id"?: string,"profile_id"?: string,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_field_values_link_fkey"
      columns: ["org_id","profile_id"]
isOneToOne: false
      referencedRelation: "records_person_links"
      referencedColumns: ["org_id","profile_id"]
    }
                  ]
                },"records_household_anniversary": {
                  Row: {
                    "church_value": NonNullable<Json>,"connection_id": string,"family_id": string,"org_id": string,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "church_value"?: NonNullable<Json>,"connection_id": string,"family_id": string,"org_id"?: string,"state": string,"updated_at"?: string
                  }
                  Update: {
                    "church_value"?: NonNullable<Json>,"connection_id"?: string,"family_id"?: string,"org_id"?: string,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_household_anniversary_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_household_anniversary_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_anniversary_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_anniversary_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_household_links": {
                  Row: {
                    "confirmed_at": string,"confirmed_by": string | null,"connection_id": string,"external_family_id": string,"family_id": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "confirmed_at"?: string,"confirmed_by"?: string | null,"connection_id": string,"external_family_id": string,"family_id": string,"org_id"?: string
                  }
                  Update: {
                    "confirmed_at"?: string,"confirmed_by"?: string | null,"connection_id"?: string,"external_family_id"?: string,"family_id"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_household_links_confirmed_by_fkey"
      columns: ["confirmed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_links_confirmed_by_fkey"
      columns: ["confirmed_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_links_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_household_links_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_links_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_links_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_household_suggestions": {
                  Row: {
                    "basis": NonNullable<Json>,"connection_id": string,"created_at": string,"external_family_id": string,"family_name": string | null,"id": string,"org_id": string,"people": NonNullable<Json>,"ready": boolean,"target_family_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "basis"?: NonNullable<Json>,"connection_id": string,"created_at"?: string,"external_family_id": string,"family_name"?: string | null,"id"?: string,"org_id"?: string,"people": NonNullable<Json>,"ready": boolean,"target_family_id"?: string | null
                  }
                  Update: {
                    "basis"?: NonNullable<Json>,"connection_id"?: string,"created_at"?: string,"external_family_id"?: string,"family_name"?: string | null,"id"?: string,"org_id"?: string,"people"?: NonNullable<Json>,"ready"?: boolean,"target_family_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_household_suggestions_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_household_suggestions_target_fkey"
      columns: ["target_family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_suggestions_target_fkey"
      columns: ["target_family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_household_suggestions_target_fkey"
      columns: ["target_family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_household_values": {
                  Row: {
                    "church_value": NonNullable<Json>,"family_id": string,"field": string,"org_id": string,"state": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "church_value"?: NonNullable<Json>,"family_id": string,"field": string,"org_id"?: string,"state": string,"updated_at"?: string
                  }
                  Update: {
                    "church_value"?: NonNullable<Json>,"family_id"?: string,"field"?: string,"org_id"?: string,"state"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_household_values_link_fkey"
      columns: ["org_id","family_id"]
isOneToOne: false
      referencedRelation: "records_household_links"
      referencedColumns: ["org_id","family_id"]
    }
                  ]
                },"records_intake_requests": {
                  Row: {
                    "accept_id": string | null,"claimed_at": string | null,"consented_at": string,"failure": Database["public"]['Enums']["records_failure"] | null,"finished_at": string | null,"org_id": string,"profile_id": string,"setting_id": string | null,"state": Database["public"]['Enums']["records_intake_state"]
                  }
                  ComputedFields: never
                  Insert: {
                    "accept_id"?: string | null,"claimed_at"?: string | null,"consented_at"?: string,"failure"?: Database["public"]['Enums']["records_failure"] | null,"finished_at"?: string | null,"org_id"?: string,"profile_id": string,"setting_id"?: string | null,"state": Database["public"]['Enums']["records_intake_state"]
                  }
                  Update: {
                    "accept_id"?: string | null,"claimed_at"?: string | null,"consented_at"?: string,"failure"?: Database["public"]['Enums']["records_failure"] | null,"finished_at"?: string | null,"org_id"?: string,"profile_id"?: string,"setting_id"?: string | null,"state"?: Database["public"]['Enums']["records_intake_state"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_intake_requests_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_intake_requests_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_intake_settings": {
                  Row: {
                    "connection_id": string,"destination_id": string,"destination_name": string,"enabled_at": string,"enabled_by": string | null,"key_ciphertext": string,"key_hint": string,"org_id": string,"setting_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"destination_id": string,"destination_name": string,"enabled_at"?: string,"enabled_by"?: string | null,"key_ciphertext": string,"key_hint": string,"org_id"?: string,"setting_id"?: string
                  }
                  Update: {
                    "connection_id"?: string,"destination_id"?: string,"destination_name"?: string,"enabled_at"?: string,"enabled_by"?: string | null,"key_ciphertext"?: string,"key_hint"?: string,"org_id"?: string,"setting_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_intake_settings_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_intake_settings_enabled_by_fkey"
      columns: ["enabled_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_intake_settings_enabled_by_fkey"
      columns: ["enabled_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_org_settings": {
                  Row: {
                    "mode": string,"org_id": string,"suggest_children": boolean,"updated_at": string,"updated_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "mode"?: string,"org_id"?: string,"suggest_children"?: boolean,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Update: {
                    "mode"?: string,"org_id"?: string,"suggest_children"?: boolean,"updated_at"?: string,"updated_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_org_settings_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "records_org_settings_updated_by_fkey"
      columns: ["updated_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_org_settings_updated_by_fkey"
      columns: ["updated_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_pending_household_clears": {
                  Row: {
                    "connection_id": string,"family_id": string,"field": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"family_id": string,"field": string,"org_id"?: string
                  }
                  Update: {
                    "connection_id"?: string,"family_id"?: string,"field"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_pending_household_clears_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_pending_household_clears_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_pending_household_clears_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_pending_household_clears_family_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_pending_person_clears": {
                  Row: {
                    "connection_id": string,"field": string,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"field": string,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "connection_id"?: string,"field"?: string,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_pending_person_clears_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_pending_person_clears_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_pending_person_clears_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_person_links": {
                  Row: {
                    "connection_id": string,"external_person_id": string,"linked_at": string,"linked_by": string | null,"org_id": string,"profile_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"external_person_id": string,"linked_at"?: string,"linked_by"?: string | null,"org_id"?: string,"profile_id": string
                  }
                  Update: {
                    "connection_id"?: string,"external_person_id"?: string,"linked_at"?: string,"linked_by"?: string | null,"org_id"?: string,"profile_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_person_links_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_person_links_linked_by_fkey"
      columns: ["linked_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_person_links_linked_by_fkey"
      columns: ["linked_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_person_links_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "records_person_links_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"records_person_state": {
                  Row: {
                    "copied_at": string | null,"notice_filled_at": string | null,"notice_seen_at": string | null,"org_id": string,"profile_id": string,"review_reason": string | null,"review_since": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "copied_at"?: string | null,"notice_filled_at"?: string | null,"notice_seen_at"?: string | null,"org_id"?: string,"profile_id": string,"review_reason"?: string | null,"review_since"?: string | null
                  }
                  Update: {
                    "copied_at"?: string | null,"notice_filled_at"?: string | null,"notice_seen_at"?: string | null,"org_id"?: string,"profile_id"?: string,"review_reason"?: string | null,"review_since"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_person_state_link_fkey"
      columns: ["org_id","profile_id"]
isOneToOne: true
      referencedRelation: "records_person_links"
      referencedColumns: ["org_id","profile_id"]
    }
                  ]
                },"records_refresh_state": {
                  Row: {
                    "connection_id": string,"cursor": string | null,"last_counts": NonNullable<Json>,"last_refreshed_at": string | null,"org_id": string,"running_since": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"cursor"?: string | null,"last_counts"?: NonNullable<Json>,"last_refreshed_at"?: string | null,"org_id"?: string,"running_since"?: string | null
                  }
                  Update: {
                    "connection_id"?: string,"cursor"?: string | null,"last_counts"?: NonNullable<Json>,"last_refreshed_at"?: string | null,"org_id"?: string,"running_since"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "records_refresh_state_connection_fkey"
      columns: ["org_id","connection_id"]
isOneToOne: false
      referencedRelation: "records_connections"
      referencedColumns: ["org_id","connection_id"]
    },{
      foreignKeyName: "records_refresh_state_org_id_fkey"
      columns: ["org_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"removed_device_sends": {
                  Row: {
                    "id": string,"org_id": string,"profile_id": string,"removed_at": string,"sent": number
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"org_id"?: string,"profile_id": string,"removed_at"?: string,"sent": number
                  }
                  Update: {
                    "id"?: string,"org_id"?: string,"profile_id"?: string,"removed_at"?: string,"sent"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "removed_device_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "removed_device_sends_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "removed_device_sends_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"reported_message_context": {
                  Row: {
                    "body": string | null,"conversation_id": string,"has_photo": boolean,"id": string,"message_id": string,"org_id": string,"outlives_message": boolean,"position": number,"report_id": string,"sender_profile_id": string | null,"tied_message_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"conversation_id": string,"has_photo"?: boolean,"id"?: string,"message_id": string,"org_id"?: string,"outlives_message"?: boolean,"position": number,"report_id": string,"sender_profile_id"?: string | null,"tied_message_id"?: never
                  }
                  Update: {
                    "body"?: string | null,"conversation_id"?: string,"has_photo"?: boolean,"id"?: string,"message_id"?: string,"org_id"?: string,"outlives_message"?: boolean,"position"?: number,"report_id"?: string,"sender_profile_id"?: string | null,"tied_message_id"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reported_message_context_message_fkey"
      columns: ["tied_message_id","conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "mls_messages"
      referencedColumns: ["id","conversation_id","org_id"]
    },{
      foreignKeyName: "reported_message_context_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reported_message_context_report_fkey"
      columns: ["report_id","org_id"]
isOneToOne: false
      referencedRelation: "reported_messages"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_message_context_sender_fkey"
      columns: ["sender_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_message_context_sender_fkey"
      columns: ["sender_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"reported_messages": {
                  Row: {
                    "conversation_id": string,"created_at": string,"id": string,"message_id": string,"note": string | null,"org_id": string,"outlives_message": boolean,"photo_count": number,"reported_text": string | null,"reporter_id": string | null,"resolution": string | null,"resolved_at": string | null,"resolved_by": string | null,"sender_profile_id": string | null,"tied_message_id": string | null,"message_deleted": boolean | null
                  }
                  ComputedFields: "message_deleted"
                  Insert: {
                    "conversation_id": string,"created_at"?: string,"id"?: string,"message_id": string,"note"?: string | null,"org_id"?: string,"outlives_message"?: boolean,"photo_count"?: number,"reported_text"?: string | null,"reporter_id"?: string | null,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"sender_profile_id"?: string | null,"tied_message_id"?: never
                  }
                  Update: {
                    "conversation_id"?: string,"created_at"?: string,"id"?: string,"message_id"?: string,"note"?: string | null,"org_id"?: string,"outlives_message"?: boolean,"photo_count"?: number,"reported_text"?: string | null,"reporter_id"?: string | null,"resolution"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"sender_profile_id"?: string | null,"tied_message_id"?: never
                  }
                  Relationships: [
                    {
      foreignKeyName: "reported_messages_message_fkey"
      columns: ["tied_message_id","conversation_id","org_id"]
isOneToOne: false
      referencedRelation: "mls_messages"
      referencedColumns: ["id","conversation_id","org_id"]
    },{
      foreignKeyName: "reported_messages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reported_messages_reporter_fkey"
      columns: ["reporter_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_messages_reporter_fkey"
      columns: ["reporter_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_messages_resolved_by_fkey"
      columns: ["resolved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_messages_resolved_by_fkey"
      columns: ["resolved_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_messages_sender_fkey"
      columns: ["sender_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "reported_messages_sender_fkey"
      columns: ["sender_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"role_changes": {
                  Row: {
                    "actor_id": string | null,"change": string,"created_at": string,"group_id": string,"id": string,"org_id": string,"permission": Database["public"]['Enums']["group_permission"] | null,"profile_id": string | null,"team_id": string | null,"team_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"change": string,"created_at"?: string,"group_id": string,"id"?: string,"org_id"?: string,"permission"?: Database["public"]['Enums']["group_permission"] | null,"profile_id"?: string | null,"team_id"?: string | null,"team_name"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"change"?: string,"created_at"?: string,"group_id"?: string,"id"?: string,"org_id"?: string,"permission"?: Database["public"]['Enums']["group_permission"] | null,"profile_id"?: string | null,"team_id"?: string | null,"team_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "role_changes_actor_id_fkey"
      columns: ["actor_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "role_changes_actor_id_fkey"
      columns: ["actor_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "role_changes_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "role_changes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "role_changes_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "role_changes_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"rsvps": {
                  Row: {
                    "created_at": string,"event_id": string,"from_series": boolean,"id": string,"occurrence_date": string,"org_id": string,"status": string,"user_id": string,"waiting_order": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_id": string,"from_series"?: boolean,"id"?: string,"occurrence_date": string,"org_id"?: string,"status": string,"user_id": string,"waiting_order"?: number | null
                  }
                  Update: {
                    "created_at"?: string,"event_id"?: string,"from_series"?: boolean,"id"?: string,"occurrence_date"?: string,"org_id"?: string,"status"?: string,"user_id"?: string,"waiting_order"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "rsvps_event_id_fkey"
      columns: ["event_id","org_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "rsvps_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "rsvps_user_id_fkey"
      columns: ["user_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "rsvps_user_id_fkey"
      columns: ["user_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_broadcasts": {
                  Row: {
                    "created_at": string,"id": string,"note": string | null,"open_dates": (string)[],"org_id": string,"recipient_count": number,"sent_by": string | null,"subject": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"note"?: string | null,"open_dates"?: (string)[],"org_id"?: string,"recipient_count"?: number,"sent_by"?: string | null,"subject": string,"team_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"note"?: string | null,"open_dates"?: (string)[],"org_id"?: string,"recipient_count"?: number,"sent_by"?: string | null,"subject"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_broadcasts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_broadcasts_sent_by_fkey"
      columns: ["sent_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_broadcasts_sent_by_fkey"
      columns: ["sent_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_broadcasts_team_id_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_reminder_passes": {
                  Row: {
                    "org_id": string,"send_date": string,"started_at": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id"?: string,"send_date": string,"started_at"?: string,"team_id": string
                  }
                  Update: {
                    "org_id"?: string,"send_date"?: string,"started_at"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_reminder_passes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_reminder_passes_team_id_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_reminder_sends": {
                  Row: {
                    "claimed_at": string | null,"org_id": string,"profile_id": string,"pushed_at": string | null,"send_date": string,"sent_at": string | null,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"org_id"?: string,"profile_id": string,"pushed_at"?: string | null,"send_date": string,"sent_at"?: string | null,"team_id": string
                  }
                  Update: {
                    "claimed_at"?: string | null,"org_id"?: string,"profile_id"?: string,"pushed_at"?: string | null,"send_date"?: string,"sent_at"?: string | null,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_reminder_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_reminder_sends_pass_fkey"
      columns: ["team_id","send_date","org_id"]
isOneToOne: false
      referencedRelation: "serving_reminder_passes"
      referencedColumns: ["team_id","send_date","org_id"]
    },{
      foreignKeyName: "serving_reminder_sends_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_reminder_sends_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_signup_attendees": {
                  Row: {
                    "org_id": string,"profile_id": string,"signup_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id"?: string,"profile_id": string,"signup_id": string
                  }
                  Update: {
                    "org_id"?: string,"profile_id"?: string,"signup_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_signup_attendees_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_signup_attendees_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signup_attendees_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signup_attendees_signup_id_fkey"
      columns: ["signup_id","org_id"]
isOneToOne: false
      referencedRelation: "serving_signups"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_signups": {
                  Row: {
                    "assigned_by": string | null,"created_at": string,"created_by": string,"family_id": string | null,"id": string,"org_id": string,"service_date": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_by"?: string | null,"created_at"?: string,"created_by": string,"family_id"?: string | null,"id"?: string,"org_id"?: string,"service_date": string,"team_id": string
                  }
                  Update: {
                    "assigned_by"?: string | null,"created_at"?: string,"created_by"?: string,"family_id"?: string | null,"id"?: string,"org_id"?: string,"service_date"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_signups_assigned_by_fkey"
      columns: ["assigned_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_assigned_by_fkey"
      columns: ["assigned_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "serving_signups_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_signups_team_id_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"serving_team_settings": {
                  Row: {
                    "date_from": string | null,"date_to": string | null,"enabled": boolean,"extra_weeks": number,"org_id": string,"reminder_days": (number)[],"reminder_method": string,"schedule": string,"send_hour": number | null,"team_id": string,"updated_at": string,"updated_by": string | null,"window_weeks": number
                  }
                  ComputedFields: never
                  Insert: {
                    "date_from"?: string | null,"date_to"?: string | null,"enabled"?: boolean,"extra_weeks"?: number,"org_id"?: string,"reminder_days"?: (number)[],"reminder_method"?: string,"schedule"?: string,"send_hour"?: number | null,"team_id": string,"updated_at"?: string,"updated_by"?: string | null,"window_weeks"?: number
                  }
                  Update: {
                    "date_from"?: string | null,"date_to"?: string | null,"enabled"?: boolean,"extra_weeks"?: number,"org_id"?: string,"reminder_days"?: (number)[],"reminder_method"?: string,"schedule"?: string,"send_hour"?: number | null,"team_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"window_weeks"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "serving_team_settings_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "serving_team_settings_team_id_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"site_settings": {
                  Row: {
                    "is_public": boolean,"key": string,"org_id": string,"updated_at": string | null,"updated_by": string | null,"value": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "is_public"?: boolean,"key": string,"org_id"?: string,"updated_at"?: string | null,"updated_by"?: string | null,"value"?: string | null
                  }
                  Update: {
                    "is_public"?: boolean,"key"?: string,"org_id"?: string,"updated_at"?: string | null,"updated_by"?: string | null,"value"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_settings_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"storage_cleanup_pending": {
                  Row: {
                    "bucket": string,"created_at": string,"id": string,"object_key": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": string,"created_at"?: string,"id"?: string,"object_key": string,"org_id"?: string
                  }
                  Update: {
                    "bucket"?: string,"created_at"?: string,"id"?: string,"object_key"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "storage_cleanup_pending_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"supper_contributions": {
                  Row: {
                    "group_id": string,"item": string,"org_id": string,"party_id": string,"rotation_id": string,"supper_id": string,"table_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"item": string,"org_id"?: string,"party_id": string,"rotation_id": string,"supper_id": string,"table_id": string,"updated_at"?: string
                  }
                  Update: {
                    "group_id"?: string,"item"?: string,"org_id"?: string,"party_id"?: string,"rotation_id"?: string,"supper_id"?: string,"table_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_contributions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_contributions_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "supper_contributions_seat_fkey"
      columns: ["table_id","party_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_seats"
      referencedColumns: ["table_id","party_id","org_id"]
    },{
      foreignKeyName: "supper_contributions_supper_fkey"
      columns: ["supper_id","table_id","rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "suppers"
      referencedColumns: ["id","table_id","rotation_id","group_id","org_id"]
    }
                  ]
                },"supper_drafts": {
                  Row: {
                    "body": NonNullable<Json>,"group_id": string,"org_id": string,"rotation_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": NonNullable<Json>,"group_id": string,"org_id"?: string,"rotation_id": string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: NonNullable<Json>,"group_id"?: string,"org_id"?: string,"rotation_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_drafts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_drafts_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_feed_tokens": {
                  Row: {
                    "created_at": string,"expires_at": string,"org_id": string,"profile_id": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at": string,"org_id"?: string,"profile_id": string,"token_hash": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"org_id"?: string,"profile_id"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_feed_tokens_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_feed_tokens_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_feed_tokens_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"supper_parties": {
                  Row: {
                    "access_notes": string | null,"can_host": boolean,"created_at": string,"created_by": string | null,"group_id": string,"id": string,"kids_welcome": boolean | null,"org_id": string,"pets": string | null,"preferred_rotation_date_id": string | null,"rotation_id": string,"seats": number | null,"status": string,"updated_at": string,"withdrawn_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "access_notes"?: string | null,"can_host"?: boolean,"created_at"?: string,"created_by"?: string | null,"group_id": string,"id"?: string,"kids_welcome"?: boolean | null,"org_id"?: string,"pets"?: string | null,"preferred_rotation_date_id"?: string | null,"rotation_id": string,"seats"?: number | null,"status"?: string,"updated_at"?: string,"withdrawn_at"?: string | null
                  }
                  Update: {
                    "access_notes"?: string | null,"can_host"?: boolean,"created_at"?: string,"created_by"?: string | null,"group_id"?: string,"id"?: string,"kids_welcome"?: boolean | null,"org_id"?: string,"pets"?: string | null,"preferred_rotation_date_id"?: string | null,"rotation_id"?: string,"seats"?: number | null,"status"?: string,"updated_at"?: string,"withdrawn_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_parties_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_parties_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_parties_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_parties_preferred_date_fkey"
      columns: ["preferred_rotation_date_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotation_dates"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_parties_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_party_addresses": {
                  Row: {
                    "address_line1": string,"address_line2": string | null,"city": string | null,"group_id": string,"org_id": string,"party_id": string,"postal_code": string | null,"rotation_id": string,"state": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1": string,"address_line2"?: string | null,"city"?: string | null,"group_id": string,"org_id"?: string,"party_id": string,"postal_code"?: string | null,"rotation_id": string,"state"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "address_line1"?: string,"address_line2"?: string | null,"city"?: string | null,"group_id"?: string,"org_id"?: string,"party_id"?: string,"postal_code"?: string | null,"rotation_id"?: string,"state"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_party_addresses_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_party_addresses_party_fkey"
      columns: ["party_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_parties"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_party_addresses_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_party_members": {
                  Row: {
                    "created_at": string,"group_id": string,"org_id": string,"party_id": string,"profile_id": string,"rotation_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"org_id"?: string,"party_id": string,"profile_id": string,"rotation_id": string
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"org_id"?: string,"party_id"?: string,"profile_id"?: string,"rotation_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_party_members_group_member_fkey"
      columns: ["group_id","profile_id","org_id"]
isOneToOne: false
      referencedRelation: "group_members"
      referencedColumns: ["group_id","profile_id","org_id"]
    },{
      foreignKeyName: "supper_party_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_party_members_party_fkey"
      columns: ["party_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_parties"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_party_members_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_party_notes": {
                  Row: {
                    "food_notes": string,"group_id": string,"org_id": string,"party_id": string,"rotation_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "food_notes": string,"group_id": string,"org_id"?: string,"party_id": string,"rotation_id": string,"updated_at"?: string
                  }
                  Update: {
                    "food_notes"?: string,"group_id"?: string,"org_id"?: string,"party_id"?: string,"rotation_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_party_notes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_party_notes_party_fkey"
      columns: ["party_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_parties"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_party_notes_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_party_unavailable_dates": {
                  Row: {
                    "group_id": string,"org_id": string,"party_id": string,"rotation_date_id": string,"rotation_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"org_id"?: string,"party_id": string,"rotation_date_id": string,"rotation_id": string
                  }
                  Update: {
                    "group_id"?: string,"org_id"?: string,"party_id"?: string,"rotation_date_id"?: string,"rotation_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_party_unavailable_dates_date_fkey"
      columns: ["rotation_date_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotation_dates"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_party_unavailable_dates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_party_unavailable_dates_party_fkey"
      columns: ["party_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_parties"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_party_unavailable_dates_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_reminder_passes": {
                  Row: {
                    "org_id": string,"started_at": string,"supper_date": string,"supper_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id"?: string,"started_at"?: string,"supper_date": string,"supper_id": string
                  }
                  Update: {
                    "org_id"?: string,"started_at"?: string,"supper_date"?: string,"supper_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_reminder_passes_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_reminder_passes_supper_fkey"
      columns: ["supper_id","org_id"]
isOneToOne: false
      referencedRelation: "suppers"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"supper_reminder_sends": {
                  Row: {
                    "claimed_at": string | null,"org_id": string,"profile_id": string,"pushed_at": string | null,"sent_at": string | null,"supper_date": string,"supper_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"org_id"?: string,"profile_id": string,"pushed_at"?: string | null,"sent_at"?: string | null,"supper_date": string,"supper_id": string
                  }
                  Update: {
                    "claimed_at"?: string | null,"org_id"?: string,"profile_id"?: string,"pushed_at"?: string | null,"sent_at"?: string | null,"supper_date"?: string,"supper_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_reminder_sends_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_reminder_sends_pass_fkey"
      columns: ["supper_id","supper_date","org_id"]
isOneToOne: false
      referencedRelation: "supper_reminder_passes"
      referencedColumns: ["supper_id","supper_date","org_id"]
    },{
      foreignKeyName: "supper_reminder_sends_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_reminder_sends_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"supper_replies": {
                  Row: {
                    "org_id": string,"profile_id": string,"replied_by": string | null,"status": string,"supper_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "org_id"?: string,"profile_id": string,"replied_by"?: string | null,"status": string,"supper_id": string,"updated_at"?: string
                  }
                  Update: {
                    "org_id"?: string,"profile_id"?: string,"replied_by"?: string | null,"status"?: string,"supper_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_replies_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_replies_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_replies_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_replies_replied_by_fkey"
      columns: ["replied_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_replies_replied_by_fkey"
      columns: ["replied_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_replies_supper_fkey"
      columns: ["supper_id","org_id"]
isOneToOne: false
      referencedRelation: "suppers"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"supper_rotation_dates": {
                  Row: {
                    "created_at": string,"group_id": string,"id": string,"org_id": string,"rotation_id": string,"starts_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"id"?: string,"org_id"?: string,"rotation_id": string,"starts_at": string
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"id"?: string,"org_id"?: string,"rotation_id"?: string,"starts_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_rotation_dates_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_rotation_dates_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_rotations": {
                  Row: {
                    "allow_back_to_back_hosting": boolean,"bring_list_enabled": boolean,"created_at": string,"created_by": string | null,"default_start_time": string,"ended_at": string | null,"ends_on": string,"format": string,"group_id": string,"id": string,"length_months": number | null,"org_id": string,"previous_rotation_id": string | null,"published_at": string | null,"repeat_kind": string,"repeat_week_of_month": number | null,"repeat_weeks": number | null,"signup_closes_on": string,"starts_on": string,"status": string,"table_size_max": number,"table_size_min": number,"title": string,"updated_at": string,"weekday": number
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_back_to_back_hosting"?: boolean,"bring_list_enabled"?: boolean,"created_at"?: string,"created_by"?: string | null,"default_start_time"?: string,"ended_at"?: string | null,"ends_on": string,"format": string,"group_id": string,"id"?: string,"length_months"?: number | null,"org_id"?: string,"previous_rotation_id"?: string | null,"published_at"?: string | null,"repeat_kind": string,"repeat_week_of_month"?: number | null,"repeat_weeks"?: number | null,"signup_closes_on": string,"starts_on": string,"status"?: string,"table_size_max"?: number,"table_size_min"?: number,"title": string,"updated_at"?: string,"weekday": number
                  }
                  Update: {
                    "allow_back_to_back_hosting"?: boolean,"bring_list_enabled"?: boolean,"created_at"?: string,"created_by"?: string | null,"default_start_time"?: string,"ended_at"?: string | null,"ends_on"?: string,"format"?: string,"group_id"?: string,"id"?: string,"length_months"?: number | null,"org_id"?: string,"previous_rotation_id"?: string | null,"published_at"?: string | null,"repeat_kind"?: string,"repeat_week_of_month"?: number | null,"repeat_weeks"?: number | null,"signup_closes_on"?: string,"starts_on"?: string,"status"?: string,"table_size_max"?: number,"table_size_min"?: number,"title"?: string,"updated_at"?: string,"weekday"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_rotations_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_rotations_created_by_fkey"
      columns: ["created_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_rotations_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "supper_rotations_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_rotations_previous_rotation_id_fkey"
      columns: ["previous_rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"supper_seats": {
                  Row: {
                    "group_id": string,"left_at": string | null,"org_id": string,"party_id": string,"rotation_id": string,"seated_at": string,"table_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"left_at"?: string | null,"org_id"?: string,"party_id": string,"rotation_id": string,"seated_at"?: string,"table_id": string
                  }
                  Update: {
                    "group_id"?: string,"left_at"?: string | null,"org_id"?: string,"party_id"?: string,"rotation_id"?: string,"seated_at"?: string,"table_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_seats_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_seats_party_fkey"
      columns: ["party_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_parties"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_seats_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "supper_seats_table_fkey"
      columns: ["table_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_tables"
      referencedColumns: ["id","rotation_id","org_id"]
    }
                  ]
                },"supper_tables": {
                  Row: {
                    "created_at": string,"group_id": string,"id": string,"org_id": string,"position": number,"rotation_date_id": string | null,"rotation_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"group_id": string,"id"?: string,"org_id"?: string,"position": number,"rotation_date_id"?: string | null,"rotation_id": string
                  }
                  Update: {
                    "created_at"?: string,"group_id"?: string,"id"?: string,"org_id"?: string,"position"?: number,"rotation_date_id"?: string | null,"rotation_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supper_tables_date_fkey"
      columns: ["rotation_date_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotation_dates"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "supper_tables_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supper_tables_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"suppers": {
                  Row: {
                    "created_at": string,"follows_rotation_date": boolean,"group_id": string,"host_party_id": string | null,"host_unavailable": boolean,"id": string,"length_minutes": number,"org_id": string,"rotation_date_id": string,"rotation_id": string,"starts_at": string,"table_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"follows_rotation_date"?: boolean,"group_id": string,"host_party_id"?: string | null,"host_unavailable"?: boolean,"id"?: string,"length_minutes"?: number,"org_id"?: string,"rotation_date_id": string,"rotation_id": string,"starts_at": string,"table_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"follows_rotation_date"?: boolean,"group_id"?: string,"host_party_id"?: string | null,"host_unavailable"?: boolean,"id"?: string,"length_minutes"?: number,"org_id"?: string,"rotation_date_id"?: string,"rotation_id"?: string,"starts_at"?: string,"table_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "suppers_date_fkey"
      columns: ["rotation_date_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotation_dates"
      referencedColumns: ["id","rotation_id","org_id"]
    },{
      foreignKeyName: "suppers_host_seat_fkey"
      columns: ["table_id","host_party_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_seats"
      referencedColumns: ["table_id","party_id","org_id"]
    },{
      foreignKeyName: "suppers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "suppers_rotation_fkey"
      columns: ["rotation_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_rotations"
      referencedColumns: ["id","group_id","org_id"]
    },{
      foreignKeyName: "suppers_table_fkey"
      columns: ["table_id","rotation_id","org_id"]
isOneToOne: false
      referencedRelation: "supper_tables"
      referencedColumns: ["id","rotation_id","org_id"]
    }
                  ]
                },"team_join_notices": {
                  Row: {
                    "claimed_at": string | null,"created_at": string,"email_after": string | null,"id": string,"kind": string,"org_id": string,"recipient_id": string,"request_id": string,"state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"id"?: string,"kind": string,"org_id"?: string,"recipient_id": string,"request_id": string,"state"?: string
                  }
                  Update: {
                    "claimed_at"?: string | null,"created_at"?: string,"email_after"?: string | null,"id"?: string,"kind"?: string,"org_id"?: string,"recipient_id"?: string,"request_id"?: string,"state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_join_notices_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_join_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_notices_recipient_fkey"
      columns: ["recipient_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_notices_request_fkey"
      columns: ["request_id","org_id"]
isOneToOne: false
      referencedRelation: "team_join_requests"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"team_join_requests": {
                  Row: {
                    "answered_at": string | null,"answered_by": string | null,"created_at": string,"id": string,"org_id": string,"profile_id": string,"status": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answered_at"?: string | null,"answered_by"?: string | null,"created_at"?: string,"id"?: string,"org_id"?: string,"profile_id": string,"status"?: string,"team_id": string
                  }
                  Update: {
                    "answered_at"?: string | null,"answered_by"?: string | null,"created_at"?: string,"id"?: string,"org_id"?: string,"profile_id"?: string,"status"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_join_requests_answered_by_fkey"
      columns: ["answered_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_requests_answered_by_fkey"
      columns: ["answered_by","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_join_requests_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_requests_profile_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_join_requests_team_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"team_members": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"is_leader": boolean,"org_id": string,"profile_id": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"is_leader"?: boolean,"org_id"?: string,"profile_id": string,"team_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"is_leader"?: boolean,"org_id"?: string,"profile_id"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_members_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_members_profile_id_fkey"
      columns: ["profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "team_members_team_id_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"team_page_items": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"org_id": string,"position": number,"team_id": string,"title": string,"url": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind": string,"org_id"?: string,"position": number,"team_id": string,"title": string,"url"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"org_id"?: string,"position"?: number,"team_id"?: string,"title"?: string,"url"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_page_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_page_items_team_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"team_pages": {
                  Row: {
                    "about": string,"org_id": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "about": string,"org_id"?: string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "about"?: string,"org_id"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_pages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_pages_team_fkey"
      columns: ["team_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"team_permissions": {
                  Row: {
                    "granted_at": string,"granted_by": string | null,"group_id": string,"org_id": string,"permission": Database["public"]['Enums']["group_permission"],"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"granted_by"?: string | null,"group_id": string,"org_id"?: string,"permission": Database["public"]['Enums']["group_permission"],"team_id": string
                  }
                  Update: {
                    "granted_at"?: string,"granted_by"?: string | null,"group_id"?: string,"org_id"?: string,"permission"?: Database["public"]['Enums']["group_permission"],"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_permissions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "team_permissions_team_fkey"
      columns: ["team_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "chat_enabled": boolean,"color": string | null,"created_at": string,"created_by": string | null,"description": string | null,"display_order": number,"group_id": string,"icon": string | null,"id": string,"is_serving_role": boolean,"join_requests_open": boolean,"name": string,"org_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "chat_enabled"?: boolean,"color"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"display_order"?: number,"group_id": string,"icon"?: string | null,"id"?: string,"is_serving_role"?: boolean,"join_requests_open"?: boolean,"name": string,"org_id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "chat_enabled"?: boolean,"color"?: string | null,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"display_order"?: number,"group_id"?: string,"icon"?: string | null,"id"?: string,"is_serving_role"?: boolean,"join_requests_open"?: boolean,"name"?: string,"org_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "teams_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"usage_counts": {
                  Row: {
                    "kind": string,"org_id": string,"pattern": string,"total": number,"usage_date": string
                  }
                  ComputedFields: never
                  Insert: {
                    "kind": string,"org_id"?: string,"pattern": string,"total": number,"usage_date": string
                  }
                  Update: {
                    "kind"?: string,"org_id"?: string,"pattern"?: string,"total"?: number,"usage_date"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_counts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "families_directory": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"anniversary": string | null,"city": string | null,"created_at": string,"family_name": string,"id": string,"org_id": string,"phone_home": string | null,"photo_url": string | null,"postal_code": string | null,"state": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                           "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"city"?: string | null,"created_at"?: string | null,"family_name"?: string | null,"id"?: string | null,"org_id"?: string | null,"phone_home"?: never,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string | null
                         }
                        Update: {
                           "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"city"?: string | null,"created_at"?: string | null,"family_name"?: string | null,"id"?: string | null,"org_id"?: string | null,"phone_home"?: never,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "family_units_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"families_directory_full": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"anniversary": string | null,"anniversary_day": number | null,"anniversary_month": number | null,"anniversary_year": number | null,"city": string | null,"created_at": string,"family_members_list": Json | null,"family_name": string,"id": string,"members": NonNullable<Json>,"org_id": string,"phone_home": string | null,"phone_profile_id": string | null,"photo_url": string | null,"postal_code": string | null,"state": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                           "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"anniversary_day"?: number | null,"anniversary_month"?: number | null,"anniversary_year"?: number | null,"city"?: string | null,"created_at"?: string | null,"family_members_list"?: never,"family_name"?: string | null,"id"?: string | null,"members"?: never,"org_id"?: string | null,"phone_home"?: never,"phone_profile_id"?: string | null,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string | null
                         }
                        Update: {
                           "address_line1"?: string | null,"address_line2"?: string | null,"anniversary"?: string | null,"anniversary_day"?: number | null,"anniversary_month"?: number | null,"anniversary_year"?: number | null,"city"?: string | null,"created_at"?: string | null,"family_members_list"?: never,"family_name"?: string | null,"id"?: string | null,"members"?: never,"org_id"?: string | null,"phone_home"?: never,"phone_profile_id"?: string | null,"photo_url"?: string | null,"postal_code"?: string | null,"state"?: string | null,"updated_at"?: string | null
                         }
                        Relationships: [
                    {
      foreignKeyName: "family_units_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "family_units_phone_profile_id_fkey"
      columns: ["phone_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "family_units_phone_profile_id_fkey"
      columns: ["phone_profile_id","org_id"]
isOneToOne: false
      referencedRelation: "profiles_directory"
      referencedColumns: ["id","org_id"]
    }
                  ]
                },"prayer_wall": {
                  Row: {
                    "audience": Database["public"]['Enums']["prayer_audience"],"author_hash": string | null,"avatar_url": string | null,"body": string | null,"body_ciphertext": string | null,"can_moderate": boolean | null,"created_at": string,"first_name": string | null,"group_id": string,"hidden_author_id": string | null,"i_am_praying": boolean,"id": string,"is_anonymous": boolean,"is_answered": boolean,"last_name": string | null,"mine": boolean,"org_id": string,"prayer_team_id": string | null,"praying_count": number,"preferred_name": string | null,"suffix": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "prayer_requests_group_id_fkey"
      columns: ["group_id","org_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "prayer_requests_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "prayer_requests_prayer_team_fkey"
      columns: ["prayer_team_id","group_id","org_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","group_id","org_id"]
    }
                  ]
                },"profiles_directory": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"anniversary": string | null,"avatar_url": string | null,"bio": string | null,"birth_day": number | null,"birth_month": number | null,"birth_year": number | null,"city": string | null,"created_at": string | null,"email": string | null,"employer": string | null,"family_id": string | null,"first_name": string | null,"gender": string | null,"groups": NonNullable<Json>,"has_login": boolean,"id": string,"last_name": string | null,"occupation": string | null,"org_id": string,"phone_home": string | null,"phone_mobile": string | null,"phone_work": string | null,"phonetic_first_name": string | null,"phonetic_last_name": string | null,"postal_code": string | null,"preferred_name": string | null,"relationship": string,"role": string,"social_profiles": Json | null,"state": string | null,"suffix": string | null,"website_kind": string | null,"website_url": string | null,"work_email": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "families_directory_full"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_family_id_fkey"
      columns: ["family_id","org_id"]
isOneToOne: false
      referencedRelation: "family_units"
      referencedColumns: ["id","org_id"]
    },{
      foreignKeyName: "profiles_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "admin_family_link_add":
{ Args: { "_asked_is": string,"_person_id": string,"_profile_id": string }; Returns: undefined
                           },
"admin_family_link_search":
{ Args: { "_profile_id": string,"_query": string }; Returns: {
              "avatar_url": string,"first_name": string,"has_login": boolean,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"admin_family_requests_count":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"admin_family_requests_waiting":
{ Args: Record<PropertyKey, never>; Returns: {
              "asked_first_name": string,"asked_id": string,"asked_is": string,"asked_last_name": string,"asked_preferred_name": string,"asked_suffix": string,"asker_first_name": string,"asker_id": string,"asker_last_name": string,"asker_preferred_name": string,"asker_suffix": string,"created_at": string,"id": string
            }[]
                           },
"admin_member_emails":
{ Args: Record<PropertyKey, never>; Returns: {
              "email": string,"profile_id": string
            }[]
                           },
"admin_person_family":
{ Args: { "_profile_id": string }; Returns: {
              "avatar_url": string,"created_at": string,"first_name": string,"gender": string,"has_login": boolean,"id": string,"kind": string,"last_name": string,"person_id": string,"person_is": string,"preferred_name": string,"suffix": string
            }[]
                           },
"app_current_org_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"app_reads_cancelled_events":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"app_request_org_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"can_add_team_file":
{ Args: { "_name": string }; Returns: boolean
                           },
"can_answer_team_requests":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"can_change_team_members":
{ Args: { "_row_is_lead": boolean,"_team_id": string }; Returns: boolean
                           },
"can_delete_event":
{ Args: { "_event_id": string }; Returns: boolean
                           },
"can_edit_team_page":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"can_manage_event":
{ Args: { "_event_id": string }; Returns: boolean
                           },
"can_moderate_prayer_request":
{ Args: { "_request_id": string }; Returns: boolean
                           },
"can_post_conversation":
{ Args: { "_conversation_id": string }; Returns: boolean
                           },
"can_read_conversation":
{ Args: { "_conversation_id": string }; Returns: boolean
                           },
"can_read_team_file":
{ Args: { "_name": string }; Returns: boolean
                           },
"can_read_team_page":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"can_review_reports":
{ Args: { "_conversation_id": string }; Returns: boolean
                           },
"cancelled_events":
{ Args: { "_group_id"?: string }; Returns: {
              "event_id": string,"group_id": string,"is_every_date": boolean,"occurrence_date": string,"starts_at": string,"title": string
            }[]
                           },
"content_report":
{ Args: { "_kind": string,"_note"?: string,"_target_id": string }; Returns: string
                           },
"content_report_delete":
{ Args: { "_report_id": string }; Returns: Json
                           },
"content_report_dismiss":
{ Args: { "_report_id": string }; Returns: undefined
                           },
"content_report_file":
{ Args: { "_kind": string,"_note": string,"_reporter": string,"_target_id": string }; Returns: string
                           },
"conversation_add_members":
{ Args: { "_conversation_id": string,"_member_ids": (string)[] }; Returns: undefined
                           },
"conversation_closed":
{ Args: { "_conversation_id": string }; Returns: boolean
                           },
"conversation_commit":
{ Args: { "_commit": string,"_conversation_id": string,"_device_id": string,"_epoch": number,"_settles"?: (string)[],"_welcome_device_ids"?: (string)[],"_welcomes"?: (string)[] }; Returns: number
                           },
"conversation_devices":
{ Args: { "_conversation_id": string }; Returns: {
              "device_id": string,"profile_id": string
            }[]
                           },
"conversation_id_or_null":
{ Args: { "_text": string }; Returns: string
                           },
"conversation_leave":
{ Args: { "_conversation_id": string }; Returns: undefined
                           },
"conversation_list":
{ Args: Record<PropertyKey, never>; Returns: {
              "conversation_id": string,"epoch": number,"group_id": string,"kind": string,"last_read_seq": number,"last_seq": number,"muted": boolean,"other_profile_id": string,"team_id": string
            }[]
                           },
"conversation_people":
{ Args: { "_conversation_id": string }; Returns: string[]
                           },
"conversation_reader":
{ Args: { "_conversation_id": string,"_profile_id": string }; Returns: boolean
                           },
"conversation_readers":
{ Args: { "_conversation_id": string }; Returns: string[]
                           },
"conversation_start_chat":
{ Args: { "_member_ids": (string)[] }; Returns: string
                           },
"conversation_start_direct":
{ Args: { "_other": string }; Returns: string
                           },
"correct_household_primaries":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"create_own_household":
{ Args: { "_family_name": string }; Returns: string
                           },
"current_family_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"delete_person":
{ Args: { "_anonymous_request_ids"?: (string)[],"_hidden_comment_ids"?: (string)[],"_org_id": string,"_person_id": string }; Returns: Json
                           },
"device_register":
{ Args: { "_credential_key": string,"_device_id": string }; Returns: undefined
                           },
"device_remove":
{ Args: { "_device_id": string }; Returns: undefined
                           },
"device_set_signed_out":
{ Args: { "_device_id": string,"_locked_at": string }; Returns: undefined
                           },
"discoverable_groups":
{ Args: Record<PropertyKey, never>; Returns: {
              "color": string,"description": string,"id": string,"is_private": boolean,"join_policy": string,"member_count": number,"name": string,"request_status": string,"viewer_role": string
            }[]
                           },
"email_quota_consume":
{ Args: { "_n": number,"_org_id": string }; Returns: boolean
                           },
"event_act":
{ Args: { "_action": string,"_change"?: Json,"_event_id": string,"_note"?: string,"_occurrence_date"?: string,"_request_id"?: string,"_tells"?: boolean }; Returns: {
              "asks": string,"is_new": boolean,"notice_id": string
            }[]
                           },
"event_add":
{ Args: { "_event": Json,"_questions"?: Json }; Returns: undefined
                           },
"event_add_and_tell":
{ Args: { "_event": Json,"_questions": Json,"_tell_group": boolean }; Returns: undefined
                           },
"event_answer_changes_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"event_answer_choice_set":
{ Args: { "_choice": string,"_event_id": string }; Returns: undefined
                           },
"event_answer_claim":
{ Args: { "_before": string,"_limit": number,"_mode": string,"_org_id": string,"_skip_hosts"?: (string)[] }; Returns: {
              "can_email": boolean,"can_push": boolean,"dates": Json,"email": string,"events": Json,"host_id": string,"people": Json,"tells": Json
            }[]
                           },
"event_answer_counts_lock":
{ Args: { "_event_id": string,"_holder": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_answer_counts_settle":
{ Args: { "_event_id": string,"_family_id": string,"_occurrence_date": string,"_org_id": string,"_profile_id": string }; Returns: undefined
                           },
"event_answer_date_lock":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_answer_drop":
{ Args: { "_change_ids": (number)[],"_host_id": string,"_org_id": string }; Returns: undefined
                           },
"event_answer_email_take_back":
{ Args: { "_before": string,"_org_id": string }; Returns: number
                           },
"event_answer_emails_prune":
{ Args: { "_org_id": string }; Returns: number
                           },
"event_answer_holds":
{ Args: { "_date": string,"_event_id": string,"_host_id": string,"_mode": string,"_org_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_answer_log":
{ Args: { "_changes": Json,"_date": string,"_event_id": string,"_is_move": boolean,"_org_id": string,"_profile_id": string,"_save_id": string }; Returns: undefined
                           },
"event_answer_reachable":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_answer_release":
{ Args: { "_notice_id": string,"_org_id": string }; Returns: undefined
                           },
"event_answer_reopen":
{ Args: { "_notice_ids": (string)[],"_org_id": string }; Returns: undefined
                           },
"event_answer_save_end":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"event_answer_save_start":
{ Args: { "_date": string,"_event_id": string,"_people": (string)[] }; Returns: undefined
                           },
"event_answer_settle":
{ Args: { "_expires_at"?: string,"_notice_id": string,"_org_id": string,"_payload"?: Json }; Returns: boolean
                           },
"event_answer_stamp":
{ Args: { "_change_ids": (number)[],"_host_id": string,"_is_push": boolean,"_notice_id": string,"_org_id": string }; Returns: boolean
                           },
"event_answer_states":
{ Args: { "_date": string,"_event_id": string,"_people": (string)[] }; Returns: Json
                           },
"event_answer_totals":
{ Args: { "_date": string,"_event_id": string,"_org_id": string }; Returns: {
              "adults": number,"cant_go": number,"going": number,"kids": number,"maybe": number,"no_reply": number
            }[]
                           },
"event_answered_questions":
{ Args: { "_event_id": string }; Returns: (string)[]
                           },
"event_answers_lock":
{ Args: { "_event_id": string,"_occurrence_date": string,"_profile_ids": (string)[] }; Returns: undefined
                           },
"event_attendee_choices":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "choice_id": string,"family_id": string,"people": number,"profile_id": string
            }[]
                           },
"event_attendee_counts":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "childcare_kids": number,"family_id": string,"others_adults": number,"others_kids": number,"profile_id": string,"waiting_order": number
            }[]
                           },
"event_attendee_sets":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "counts_id": string,"family_id": string,"going_kids": number,"profile_id": string,"waiting_order": number
            }[]
                           },
"event_can_move_in":
{ Args: { "_group_id": string,"_org_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_cancel":
{ Args: { "_event_id": string,"_occurrence_date"?: string }; Returns: undefined
                           },
"event_chat_closed":
{ Args: { "_at"?: string,"_event_id": string }; Returns: boolean
                           },
"event_chat_closes_at":
{ Args: { "_event_id": string }; Returns: string
                           },
"event_chat_entitled":
{ Args: { "_event_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_chat_host":
{ Args: { "_event_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_chat_hosts":
{ Args: { "_conversation_id": string,"_profile_ids": (string)[] }; Returns: string[]
                           },
"event_chat_mine":
{ Args: { "_conversation_id": string }; Returns: boolean
                           },
"event_chat_reconcile":
{ Args: { "_event_id": string,"_profile_id"?: string }; Returns: undefined
                           },
"event_chat_reconcile_group":
{ Args: { "_group_id": string,"_org_id": string,"_profile_id": string }; Returns: undefined
                           },
"event_chats":
{ Args: Record<PropertyKey, never>; Returns: {
              "closes_at": string,"conversation_id": string,"event_id": string,"event_title": string,"group_id": string,"group_name": string,"since_seq": number
            }[]
                           },
"event_choice_totals":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "choice_id": string,"people": number
            }[]
                           },
"event_coming_dates":
{ Args: { "_after": string,"_event_id": string,"_until": string }; Returns: {
              "exception_id": string,"occurrence_date": string,"starts_at": string,"state": string
            }[]
                           },
"event_contact_is_host":
{ Args: { "_event_id": string,"_profile_id": string }; Returns: boolean
                           },
"event_contact_phone":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: string
                           },
"event_contact_reader":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: string
                           },
"event_date_facts":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "asks_others": boolean,"edited_id": string,"group_id": string,"is_held": boolean,"org_id": string,"reply_by": string,"rsvps_on": boolean,"spot_limit": number,"starts_at": string,"title": string
            }[]
                           },
"event_date_is_cancelled":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: boolean
                           },
"event_date_is_on":
{ Args: { "_event_id": string,"_occurrence_date": string,"_org_id": string }; Returns: boolean
                           },
"event_date_lock":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_date_state":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "exception_id": string,"starts_at": string,"state": string
            }[]
                           },
"event_date_times":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "ends_at": string,"is_open": boolean,"starts_at": string
            }[]
                           },
"event_dated_tables":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"event_dates_moving":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"event_dates_rekey":
{ Args: { "_event_id": string,"_from": (string)[],"_org_id": string,"_to": (string)[] }; Returns: undefined
                           },
"event_day_of_slot":
{ Args: { "_every": number,"_first": string,"_frequency": string,"_slot": number }; Returns: string
                           },
"event_falls_on":
{ Args: { "_day": string,"_event_id": string }; Returns: boolean
                           },
"event_fill_person_dates":
{ Args: { "_group_id": string,"_org_id": string,"_profile_id": string }; Returns: undefined
                           },
"event_fill_spots":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_food_needs":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "food_needs": string,"profile_id": string
            }[]
                           },
"event_four_weeks_after":
{ Args: { "_from": string,"_zone": string }; Returns: string
                           },
"event_going_people":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "family_id": string,"is_child": boolean,"profile_id": string
            }[]
                           },
"event_group_people":
{ Args: { "_event_id": string }; Returns: {
              "avatar_url": string,"family_id": string,"first_name": string,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"event_has_date_on":
{ Args: { "_event_id": string }; Returns: boolean
                           },
"event_head_count_totals":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "adults": number,"childcare_kids": number,"kids": number,"others": number
            }[]
                           },
"event_host_choices":
{ Args: { "_event_id"?: string,"_group_id": string }; Returns: {
              "first_name": string,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"event_ids_opening_form":
{ Args: { "_group_ids": (string)[] }; Returns: (string)[]
                           },
"event_invitation_claim":
{ Args: { "_event_id": string,"_limit": number,"_org_id": string,"_skip_profiles"?: (string)[] }; Returns: Json
                           },
"event_invitation_mark":
{ Args: { "_email_after"?: string,"_event_id": string,"_org_id": string,"_profile_ids": (string)[],"_state": string }; Returns: undefined
                           },
"event_invitations_open":
{ Args: { "_org_id": string }; Returns: string[]
                           },
"event_is_root":
{ Args: { "_event_id": string }; Returns: boolean
                           },
"event_item_acts_for":
{ Args: { "_family_id": string,"_group_id": string }; Returns: boolean
                           },
"event_item_add":
{ Args: { "_date": string,"_event_id": string,"_every_date"?: boolean,"_for_household"?: boolean,"_name": string,"_needed"?: number,"_note"?: string }; Returns: string
                           },
"event_item_assign":
{ Args: { "_date": string,"_item_id": string,"_profile_id": string }; Returns: string
                           },
"event_item_assign_choices":
{ Args: { "_date": string,"_event_id": string,"_item_id": string }; Returns: {
              "avatar_url": string,"first_name": string,"has_login": boolean,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"event_item_change":
{ Args: { "_date": string,"_every_date"?: boolean,"_item_id": string,"_name": string,"_needed": number }; Returns: undefined
                           },
"event_item_date_ended":
{ Args: { "_date": string,"_event_id": string }; Returns: boolean
                           },
"event_item_date_open":
{ Args: { "_date": string,"_event_id": string }; Returns: boolean
                           },
"event_item_delete":
{ Args: { "_date": string,"_every_date"?: boolean,"_item_id": string,"_seen"?: number }; Returns: undefined
                           },
"event_item_event_hold":
{ Args: { "_event_id": string }; Returns: undefined
                           },
"event_item_has_ended_date":
{ Args: { "_item": Omit<Database["public"]['Tables']["event_items"]['Row'], Database["public"]['Tables']["event_items"]['ComputedFields']> }; Returns: boolean
                           },
"event_item_has_other_signup":
{ Args: { "_adder": string,"_item_id": string,"_org_id": string }; Returns: boolean
                           },
"event_item_held":
{ Args: { "_date": string,"_item_id": string }; Returns: {
              "is_host": boolean,"is_own_date": boolean,"item": Database["public"]['Tables']["event_items"]['Row'],"name": string,"needed": number
            }[]
                           },
"event_item_household":
{ Args: { "_family_id": string,"_group_id": string,"_org_id": string,"_signer": string }; Returns: Json
                           },
"event_item_keep_ended":
{ Args: { "_item": Omit<Database["public"]['Tables']["event_items"]['Row'], Database["public"]['Tables']["event_items"]['ComputedFields']> }; Returns: undefined
                           },
"event_item_note_set":
{ Args: { "_note": string,"_signup_id": string }; Returns: undefined
                           },
"event_item_notices_claim":
{ Args: { "_limit": number,"_org_id": string,"_skip"?: (string)[] }; Returns: Json
                           },
"event_item_notices_mark":
{ Args: { "_email_after"?: string,"_org_id": string,"_signup_ids": (string)[],"_state": string }; Returns: undefined
                           },
"event_item_notices_prune":
{ Args: { "_org_id": string }; Returns: number
                           },
"event_item_place":
{ Args: { "_event_id": string }; Returns: {
              "event_id": string,"group_id": string,"members_add_items": boolean,"org_id": string,"repeats": boolean,"shows_names": boolean
            }[]
                           },
"event_item_sign_up":
{ Args: { "_date": string,"_for_household"?: boolean,"_item_id": string,"_note"?: string }; Returns: string
                           },
"event_item_signup_count":
{ Args: { "_date": string,"_every_date"?: boolean,"_item_id": string }; Returns: number
                           },
"event_item_signup_remove":
{ Args: { "_signup_id": string }; Returns: undefined
                           },
"event_item_signups_sweep_households":
{ Args: { "_family_id": string,"_group_id": string,"_org_id": string }; Returns: undefined
                           },
"event_item_text":
{ Args: { "_required": boolean,"_text": string }; Returns: string
                           },
"event_items_list":
{ Args: { "_date": string,"_event_id": string }; Returns: Json
                           },
"event_items_on":
{ Args: { "_date": string,"_event_id": string,"_org_id": string }; Returns: {
              "added_by": string,"created_at": string,"is_every_date": boolean,"is_member_added": boolean,"is_own_date": boolean,"item_id": string,"name": string,"needed": number
            }[]
                           },
"event_key_is_before":
{ Args: { "_before": string,"_event_id": string,"_key": string,"_org_id": string }; Returns: boolean
                           },
"event_last_date":
{ Args: { "_event_id": string }; Returns: string
                           },
"event_members_add_items_set":
{ Args: { "_event_id": string,"_on": boolean }; Returns: undefined
                           },
"event_message_audience":
{ Args: { "_choice": string,"_date": string,"_event_id": string,"_sender_id": string }; Returns: {
              "about": (string)[],"can_reach": boolean,"is_own": boolean,"reader_id": string
            }[]
                           },
"event_message_count":
{ Args: { "_choice": string,"_date": string,"_event_id": string }; Returns: {
              "people": number,"unreachable": number
            }[]
                           },
"event_message_finish":
{ Args: { "_message_id": string,"_org_id": string }; Returns: {
              "is_sent": boolean,"missed": number,"people": number,"waiting": number
            }[]
                           },
"event_message_mark":
{ Args: { "_message_id": string,"_org_id": string,"_reader_ids": (string)[],"_state": string }; Returns: undefined
                           },
"event_message_outbox":
{ Args: { "_message_id": string,"_org_id": string }; Returns: {
              "about_names": (string)[],"can_email": boolean,"can_push": boolean,"email": string,"first_name": string,"is_own": boolean,"preferred_name": string,"reader_id": string
            }[]
                           },
"event_message_page":
{ Args: { "_date": string,"_event_id": string }; Returns: string
                           },
"event_message_people":
{ Args: { "_choice": string,"_day": string,"_event_id": string,"_group_id": string,"_is_over": boolean,"_org_id": string,"_spot_limit": number }; Returns: {
              "family_id": string,"has_login": boolean,"profile_id": string
            }[]
                           },
"event_message_place":
{ Args: { "_message_id": string }; Returns: {
              "event_id": string,"occurrence": string
            }[]
                           },
"event_message_reach":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: {
              "can_email": boolean,"can_push": boolean
            }[]
                           },
"event_message_start":
{ Args: { "_body": string,"_choice": string,"_date": string,"_event_id": string,"_request_id": string }; Returns: {
              "ends_at": string,"first_name": string,"group_id": string,"is_new": boolean,"last_name": string,"message_id": string,"occurrence": string,"open_event_id": string,"org_id": string,"people": number,"preferred_name": string,"reply_to": string,"starts_at": string,"suffix": string,"title": string,"unreachable": number
            }[]
                           },
"event_message_target":
{ Args: { "_date": string,"_event_id": string }; Returns: {
              "date_event_id": string,"day": string,"ends_at": string,"event_id": string,"group_id": string,"org_id": string,"rsvps_on": boolean,"spot_limit": number,"starts_at": string,"step": number,"title": string
            }[]
                           },
"event_messages_about":
{ Args: { "_date": string,"_event_id": string }; Returns: {
              "body": string,
"choice": string,
"created_at": string,
"date_event_id": string | null,
"ends_at": string,
"event_id": string,
"finished_at": string | null,
"id": string,
"lost_on": string | null,
"missed": number | null,
"org_id": string,
"people": number | null,
"request_id": string,
"sender_id": string | null,
"sent_for": string,
"step": number | null,
"waiting": number | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "event_messages"
        isOneToOne: false
        isSetofReturn: true
      } },
"event_messages_received":
{ Args: { "_date": string,"_event_id": string }; Returns: {
              "about_names": (string)[],"body": string,"first_name": string,"id": string,"is_own": boolean,"last_name": string,"preferred_name": string,"sent_at": string,"suffix": string
            }[]
                           },
"event_messages_sent":
{ Args: { "_date": string,"_event_id": string }; Returns: {
              "body": string,"choice": string,"first_name": string,"id": string,"last_name": string,"people": number,"preferred_name": string,"sent_at": string,"suffix": string
            }[]
                           },
"event_next_date":
{ Args: { "_after": string,"_event_id": string }; Returns: {
              "occurrence_date": string,"starts_at": string
            }[]
                           },
"event_notes":
{ Args: { "_event_id": string,"_occurrence_date"?: string,"_whole"?: boolean }; Returns: {
              "first_name": string,"id": string,"last_name": string,"note": string,"preferred_name": string,"suffix": string,"told_at": string
            }[]
                           },
"event_notice_claim":
{ Args: { "_after": string,"_ask": boolean,"_edited_id": string,"_event_id": string,"_limit": number,"_occurrence_date": string,"_org_id": string,"_remind": boolean }; Returns: {
              "about": Json,"email": string,"email_reminders": boolean,"email_requests": boolean,"first_name": string,"message": string,"preferred_name": string,"profile_id": string,"push_reminders": boolean,"push_requests": boolean,"was_pushed": boolean
            }[]
                           },
"event_notice_close":
{ Args: { "_notice_id": string,"_tells"?: boolean }; Returns: string
                           },
"event_notice_finish":
{ Args: { "_missed": boolean,"_notice_id": string,"_org_id": string }; Returns: undefined
                           },
"event_notice_mark":
{ Args: { "_email"?: string,"_notice_id": string,"_org_id": string,"_profile_ids": (string)[],"_push"?: string }; Returns: number
                           },
"event_notice_open":
{ Args: { "_action": string,"_event_id": string,"_note": string,"_occurrence_date": string,"_request_id": string }; Returns: Json
                           },
"event_notice_outbox":
{ Args: { "_notice_id": string,"_org_id": string }; Returns: Json
                           },
"event_notice_pick":
{ Args: { "_dates": Json,"_event_id": string,"_notice_id": string }; Returns: number
                           },
"event_notice_result":
{ Args: { "_request_id": string }; Returns: {
              "is_sent": boolean,"missed": boolean
            }[]
                           },
"event_notice_state_dates":
{ Args: { "_event_id": string,"_key": string,"_state": string }; Returns: Json
                           },
"event_notices_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"event_open_dates":
{ Args: { "_event_id": string }; Returns: {
              "occurrence_date": string,"starts_at": string
            }[]
                           },
"event_place_answers":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_question_answered":
{ Args: { "_question_id": string }; Returns: boolean
                           },
"event_questions_save":
{ Args: { "_event_id": string,"_questions": Json,"_read": Json }; Returns: undefined
                           },
"event_refuse_answer":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: undefined
                           },
"event_refuse_edit":
{ Args: { "_can_restore": boolean }; Returns: undefined
                           },
"event_reminder_claim":
{ Args: { "_event_id": string,"_occurrence_date": string,"_org_id": string,"_reply_event_id": string }; Returns: {
              "email": string,"first_name": string,"preferred_name": string,"profile_id": string
            }[]
                           },
"event_reminder_passes_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"event_remove_from_calendar":
{ Args: { "_event_id": string,"_occurrence_date"?: string }; Returns: undefined
                           },
"event_reply_counts":
{ Args: { "_date": string,"_event_id": string }; Returns: {
              "going": number,"maybe": number
            }[]
                           },
"event_restore":
{ Args: { "_event_id": string,"_occurrence_date"?: string }; Returns: undefined
                           },
"event_schedule_day":
{ Args: { "_every": number,"_first_at": string,"_frequency": string,"_step": number }; Returns: string
                           },
"event_schedule_step":
{ Args: { "_day": string,"_every": number,"_first_at": string,"_frequency": string }; Returns: number
                           },
"event_series_apply":
{ Args: { "_dates": (string)[],"_event_id": string,"_mode": string,"_people": (string)[],"_writer"?: string }; Returns: (string)[]
                           },
"event_series_counts_settle":
{ Args: { "_event_id": string,"_home": string }; Returns: undefined
                           },
"event_series_fill":
{ Args: { "_event_id": string }; Returns: undefined
                           },
"event_series_hold":
{ Args: { "_event_id": string,"_profile_ids": (string)[] }; Returns: undefined
                           },
"event_series_lock":
{ Args: { "_event_id": string }; Returns: undefined
                           },
"event_series_restore":
{ Args: { "_event_id": string,"_occurrence_date": string,"_profile_ids": (string)[] }; Returns: undefined
                           },
"event_series_thaw":
{ Args: { "_dates": (string)[],"_event_id": string }; Returns: undefined
                           },
"event_series_yes_people":
{ Args: { "_event_id": string }; Returns: {
              "family_id": string,"is_child": boolean,"profile_id": string
            }[]
                           },
"event_set_people":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "family_id": string,"is_child": boolean,"profile_id": string,"waiting_order": number
            }[]
                           },
"event_slot_after":
{ Args: { "_after": string,"_every": number,"_first": string,"_frequency": string }; Returns: number
                           },
"event_slot_of_day":
{ Args: { "_day": string,"_every": number,"_first": string,"_frequency": string }; Returns: number
                           },
"event_spare_day":
{ Args: { "_day": string,"_taken": (string)[],"_years": number }; Returns: string
                           },
"event_spot_notices_claim":
{ Args: { "_org_id": string }; Returns: {
              "about_recipient": boolean,"edited_id": string,"email": string,"event_id": string,"first_name": string,"group_id": string,"moved_first_name": string,"moved_preferred_name": string,"notice_id": string,"occurrence_date": string,"preferred_name": string,"recipient_id": string,"starts_at": string,"title": string
            }[]
                           },
"event_spots":
{ Args: { "_event_ids": (string)[],"_from": string,"_to": string }; Returns: {
              "event_id": string,"occurrence_date": string,"taken": number,"waiting": number
            }[]
                           },
"event_spots_taken":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: number
                           },
"event_step_day":
{ Args: { "_event_id": string,"_step": number }; Returns: string
                           },
"event_step_of":
{ Args: { "_day": string,"_event_id": string }; Returns: number
                           },
"event_tell_check":
{ Args: { "_action": string,"_change"?: Json,"_event_id": string,"_occurrence_date"?: string }; Returns: string
                           },
"event_words_settle":
{ Args: { "_event_id": string,"_family_id": string,"_occurrence_date": string,"_org_id": string,"_profile_id": string }; Returns: undefined
                           },
"event_yes_people":
{ Args: { "_event_id": string,"_occurrence_date": string }; Returns: {
              "answered_at": string,"family_id": string,"from_series": boolean,"is_child": boolean,"profile_id": string,"waiting_order": number
            }[]
                           },
"family_directory_people":
{ Args: { "_family_id": string }; Returns: Json
                           },
"family_link_accept":
{ Args: { "_request_id": string }; Returns: boolean
                           },
"family_link_ask":
{ Args: { "_asked_is": string,"_person_id": string }; Returns: undefined
                           },
"family_link_ask_in_setup":
{ Args: { "_asked_is": string,"_last_name": string,"_person_id": string }; Returns: undefined
                           },
"family_link_cancel":
{ Args: { "_request_id": string }; Returns: undefined
                           },
"family_link_decline":
{ Args: { "_request_id": string }; Returns: boolean
                           },
"family_link_lock":
{ Args: { "_a": string,"_b": string }; Returns: undefined
                           },
"family_link_make":
{ Args: { "_asker": string,"_child": string,"_org": string,"_parent": string }; Returns: undefined
                           },
"family_link_notices_claim":
{ Args: { "_limit": number,"_org_id": string,"_skip"?: (string)[] }; Returns: Json
                           },
"family_link_notices_mark":
{ Args: { "_email_after"?: string,"_ids": (string)[],"_org_id": string,"_state": string }; Returns: undefined
                           },
"family_link_notices_prune":
{ Args: { "_org_id": string }; Returns: number
                           },
"family_link_refusal":
{ Args: { "_asked": string,"_asker": string,"_org": string }; Returns: string
                           },
"family_link_refuse":
{ Args: { "_reason": string }; Returns: undefined
                           },
"family_link_remove":
{ Args: { "_link_id": string }; Returns: undefined
                           },
"family_link_request":
{ Args: { "_asked": string,"_asked_is": string,"_asker": string,"_org": string }; Returns: undefined
                           },
"family_link_request_to_answer":
{ Args: { "_request_id": string }; Returns: {
              "asked_id": string,
"asked_is": string,
"asker_id": string,
"created_at": string,
"id": string,
"org_id": string,
"reach": string
            }
                          SetofOptions: {
        from: "*"
        to: "family_link_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"family_link_search":
{ Args: { "_query": string }; Returns: {
              "avatar_url": string,"first_name": string,"has_login": boolean,"id": string,"last_name": string,"preferred_name": string,"refusal": string,"suffix": string
            }[]
                           },
"family_link_suggestions":
{ Args: Record<PropertyKey, never>; Returns: {
              "avatar_url": string,"first_name": string,"has_login": boolean,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"family_links_export":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"first_name": string,"kind": string,"last_name": string,"person_is": string,"preferred_name": string,"status": string,"suffix": string
            }[]
                           },
"family_links_move":
{ Args: { "_account": string,"_member": string,"_org": string }; Returns: undefined
                           },
"family_members_retire_child_details":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"family_name_matches":
{ Args: { "_first": string,"_last": string,"_preferred": string,"_query": string,"_suffix": string }; Returns: boolean
                           },
"family_people_seen":
{ Args: { "_by_name": boolean }; Returns: string[]
                           },
"family_rows":
{ Args: { "_org": string,"_person": string }; Returns: {
              "created_at": string,"id": string,"kind": string,"person_id": string,"person_is": string
            }[]
                           },
"get_own_email":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_own_role":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_profile_role":
{ Args: { "profile_id": string }; Returns: string
                           },
"giving_can_manage_fund":
{ Args: { "_fund_id": string }; Returns: boolean
                           },
"giving_funds_apply_recipient_rules":
{ Args: Record<PropertyKey, never>; Returns: Record<string, unknown>
                           },
"giving_stewards_can_manage":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"group_create":
{ Args: { "_description"?: string,"_leader_id"?: string,"_name": string }; Returns: string
                           },
"group_create_for":
{ Args: { "_created_by": string,"_description": string,"_leader": string,"_name": string,"_org": string }; Returns: string
                           },
"group_invite_join":
{ Args: { "_token": string }; Returns: string
                           },
"group_invite_redeem":
{ Args: { "_email": string,"_name": string,"_signup_token": string,"_token": string,"_token_expires_at": string }; Returns: {
              "access_request_id": string,"group_id": string,"group_name": string,"org_id": string,"outcome": string
            }[]
                           },
"group_member_dates":
{ Args: { "_group_id": string }; Returns: {
              "changed_by": string,"joined_month": number,"joined_year": number,"profile_id": string,"since_day": number,"since_month": number,"since_origin": string,"since_year": number
            }[]
                           },
"group_member_without_account_rename":
{ Args: { "_first_name": string,"_group_id": string,"_last_name": string,"_profile_id": string }; Returns: undefined
                           },
"group_member_without_account_update":
{ Args: { "_email": string,"_first_name": string,"_group_id": string,"_last_name": string,"_phone": string,"_profile_id": string }; Returns: undefined
                           },
"group_model_backfill":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"group_request_approve":
{ Args: { "_request_id": string }; Returns: string
                           },
"has_group_permission":
{ Args: { "_group_id": string,"_permission": Database["public"]['Enums']["group_permission"] }; Returns: boolean
                           },
"has_reported_photo":
{ Args: { "_r": Omit<Database["public"]['Tables']["content_reports"]['Row'], Database["public"]['Tables']["content_reports"]['ComputedFields']> }; Returns: boolean
                           },
"hidden_group_people":
{ Args: Record<PropertyKey, never>; Returns: {
              "avatar_url": string,"first_name": string,"group_ids": (string)[],"has_login": boolean,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"household_people_counts":
{ Args: { "_family_ids": (string)[] }; Returns: {
              "family_id": string,"people": number
            }[]
                           },
"household_visible":
{ Args: { "_directory_open": boolean,"_family_id": string,"_hidden_family_ids": (string)[],"_is_admin": boolean,"_is_member": boolean,"_own_family_id": string }; Returns: boolean
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_child_without_account":
{ Args: { "_claimed_profile_id": string,"_relationship": string }; Returns: boolean
                           } |
{ Args: { "_claimed_profile_id": string,"_listed_as_adult": boolean,"_relationship": string }; Returns: boolean
                           },
"is_group_leader":
{ Args: { "_group_id": string }; Returns: boolean
                           },
"is_group_member":
{ Args: { "_group_id": string }; Returns: boolean
                           },
"is_household_manager":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_member":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_platform_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_prayer_team":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"is_prayer_team_member":
{ Args: { "_group_id": string,"_team_id": string }; Returns: boolean
                           },
"is_serving_signup_attendee":
{ Args: { "_signup_id": string }; Returns: boolean
                           },
"is_team_lead":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"join_group":
{ Args: { "_group_id": string }; Returns: string
                           },
"join_group_apply":
{ Args: { "_actor_id": string,"_group_id": string }; Returns: string
                           },
"key_packages_claim":
{ Args: { "_conversation_id": string,"_device_id"?: string,"_profile_id": string }; Returns: {
              "device_id": string,"key_package": string
            }[]
                           },
"key_packages_remaining":
{ Args: { "_device_id": string }; Returns: number
                           },
"key_packages_upload":
{ Args: { "_device_id": string,"_key_packages": (string)[] }; Returns: number
                           },
"mark_invited_listings_as_adult":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"member_account_invite_arm":
{ Args: { "_org_id": string,"_request_id": string,"_token_hash": string }; Returns: undefined
                           },
"member_account_invite_claim":
{ Args: { "_org_id": string,"_request_id": string,"_token_hash": string }; Returns: {
              "claim": string,"invite_email": string,"invite_group_id": string
            }[]
                           },
"member_account_invite_complete":
{ Args: { "_claim": string,"_org_id": string,"_request_id": string }; Returns: undefined
                           },
"member_account_invite_fence":
{ Args: { "_claim": string,"_org_id": string,"_request_id": string }; Returns: string
                           },
"member_account_invite_release":
{ Args: { "_claim": string,"_org_id": string,"_request_id": string }; Returns: undefined
                           },
"member_account_link_arm":
{ Args: { "_request_id": string }; Returns: undefined
                           },
"member_account_link_resolve":
{ Args: { "_token_hash": string }; Returns: {
              "account_id": string | null,
"armed_at": string | null,
"claim_id": string | null,
"claimed_at": string | null,
"created_at": string,
"created_by": string | null,
"email": string | null,
"expires_at": string,
"group_id": string,
"id": string,
"kind": string,
"member_id": string,
"org_id": string,
"token_hash": string,
"used_at": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "member_account_requests"
        isOneToOne: true
        isSetofReturn: false
      } },
"member_account_request_withdraw":
{ Args: { "_request_id": string }; Returns: undefined
                           },
"member_since_save":
{ Args: { "_day"?: number,"_group_id": string,"_month"?: number,"_profile_id": string,"_year"?: number }; Returns: undefined
                           },
"member_without_account_caller_holds_all_groups":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: boolean
                           },
"member_without_account_convertible":
{ Args: { "_group_id": string }; Returns: string[]
                           },
"member_without_account_invite":
{ Args: { "_email": string,"_group_id": string,"_profile_id": string }; Returns: {
              "first_name": string,"fresh": boolean,"group_name": string,"request_id": string,"request_org_id": string
            }[]
                           },
"member_without_account_link_confirm":
{ Args: { "_household_id"?: string,"_token_hash": string }; Returns: {
              "photo_keys": (string)[],"request_group_id": string
            }[]
                           },
"member_without_account_link_decline":
{ Args: { "_token_hash": string }; Returns: undefined
                           },
"member_without_account_link_preview":
{ Args: { "_token_hash": string }; Returns: {
              "group_name": string,"household_id": string,"household_name": string,"member_name": string,"requester_name": string
            }[]
                           },
"member_without_account_link_request":
{ Args: { "_account_id": string,"_group_id": string,"_profile_id": string,"_token_hash": string }; Returns: {
              "group_name": string,"member_name": string,"request_id": string,"request_org_id": string,"requester_name": string
            }[]
                           },
"message_deleted":
{ Args: { "_r": Omit<Database["public"]['Tables']["reported_messages"]['Row'], Database["public"]['Tables']["reported_messages"]['ComputedFields']> }; Returns: boolean
                           },
"message_push_recipients":
{ Args: { "_message_id": string,"_org_id": string }; Returns: {
              "profile_id": string
            }[]
                           },
"message_report":
{ Args: { "_earlier"?: Json,"_message_id": string,"_note"?: string,"_photo_count"?: number,"_text"?: string }; Returns: string
                           },
"messageable_people":
{ Args: { "_ids": (string)[],"_me": string,"_org": string }; Returns: boolean
                           },
"messages_backup_fetch":
{ Args: Record<PropertyKey, never>; Returns: {
              "ciphertext": string,"key_id": string,"wait_until": string
            }[]
                           },
"messages_backup_passkey_add":
{ Args: { "_key_id": string,"_passkey_id": string,"_sealed_key": string }; Returns: boolean
                           },
"messages_backup_replace":
{ Args: { "_asked"?: (string)[],"_ciphertext": string,"_key_id": string,"_over": (string)[],"_passkeys": Json }; Returns: string
                           },
"messages_caller_org":
{ Args: { "_require_on"?: boolean }; Returns: string
                           },
"mls_message_send":
{ Args: { "_ciphertext": string,"_content_type": string,"_conversation_id": string,"_device_id": string,"_epoch": number,"_id"?: string }; Returns: number
                           } |
{ Args: { "_ciphertext": string,"_content_type": string,"_conversation_id": string,"_device_id": string,"_epoch": number,"_id": string,"_notify": boolean }; Returns: number
                           },
"mls_messages_fetch":
{ Args: { "_after_seq"?: number,"_before_seq"?: number,"_conversation_id": string,"_device_id": string,"_limit"?: number }; Returns: {
              "ciphertext": string,"content_type": string,"created_at": string,"epoch": number,"id": string,"recipient_device_id": string,"sender_device_id": string,"seq": number
            }[]
                           },
"mls_send_allowed":
{ Args: { "_device_id": string,"_me": string,"_org": string }; Returns: undefined
                           },
"mls_send_lock":
{ Args: { "_device_ids": (string)[],"_me": string,"_org": string }; Returns: undefined
                           },
"my_event_notes":
{ Args: Record<PropertyKey, never>; Returns: {
              "action": string,"event_title": string,"group_id": string,"note": string,"occurrence_date": string,"told_at": string
            }[]
                           },
"my_family":
{ Args: Record<PropertyKey, never>; Returns: {
              "avatar_url": string,"created_at": string,"first_name": string,"gender": string,"has_login": boolean,"id": string,"kind": string,"last_name": string,"person_hidden": boolean,"person_id": string,"person_is": string,"preferred_name": string,"suffix": string,"viewer_hidden": boolean
            }[]
                           },
"my_family_refusal":
{ Args: { "_person_id": string }; Returns: string
                           },
"my_group_permissions":
{ Args: { "_org_id": string }; Returns: {
              "group_id": string,"permission": Database["public"]['Enums']["group_permission"]
            }[]
                           },
"my_household_every_date":
{ Args: { "_event_ids": (string)[] }; Returns: {
              "event_id": string,"first_name": string,"profile_id": string,"status": string
            }[]
                           },
"my_household_profile_ids":
{ Args: { "_group_id": string }; Returns: (string)[]
                           },
"my_waiting_positions":
{ Args: { "_event_ids": (string)[] }; Returns: {
              "event_id": string,"first_name": string,"from_series": boolean,"occurrence_date": string,"position": number,"profile_id": string
            }[]
                           },
"named_group_members":
{ Args: { "_group_id"?: string,"_profile_id"?: string }; Returns: {
              "group_id": string,"profile_id": string
            }[]
                           },
"org_directory_visible":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"org_email_domain_claim":
{ Args: { "_cap": number,"_domain": string,"_org_id": string }; Returns: {
              "cleanup_failed_at": string | null,
"created_at": string,
"dns_records": NonNullable<Json>,
"domain": string,
"id": string,
"last_checked_at": string | null,
"org_id": string,
"resend_domain_id": string | null,
"status": string,
"verified_at": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "org_email_domains"
        isOneToOne: true
        isSetofReturn: false
      } },
"org_group_creation_policy":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"own_member_since":
{ Args: Record<PropertyKey, never>; Returns: {
              "group_id": string,"since_day": number,"since_month": number,"since_year": number
            }[]
                           },
"own_passkey_state":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"passkey_notice_settle":
{ Args: { "_id": string,"_outcome": string,"_send_after"?: string }; Returns: undefined
                           },
"passkey_notices_claim":
{ Args: { "_limit": number }; Returns: {
              "email": string,"id": string,"user_id": string
            }[]
                           },
"passkey_offer_claim":
{ Args: { "_backup_on_here": boolean }; Returns: boolean
                           },
"passkey_registered":
{ Args: { "_credential_id": string }; Returns: boolean
                           },
"pending_group_access_requests":
{ Args: { "_group_id": string }; Returns: {
              "created_at": string,"email": string,"id": string,"name": string
            }[]
                           },
"pending_group_join_requests":
{ Args: { "_group_id": string }; Returns: {
              "created_at": string,"email": string,"first_name": string,"from_invite": boolean,"id": string,"last_name": string,"preferred_name": string,"suffix": string
            }[]
                           },
"person_deletion_outcomes":
{ Args: { "_org_id": string,"_person_id": string }; Returns: Json
                           },
"photo_url_in_folder":
{ Args: { "_id": string,"_kind": string,"_org": string,"_url": string }; Returns: boolean
                           },
"place_member_as_listing":
{ Args: { "_household_id": string,"_listing_id": string,"_member_id": string,"_relationship": string }; Returns: undefined
                           },
"prayer_content_report":
{ Args: { "_kind": string,"_note"?: string,"_reporter": string,"_target_id": string }; Returns: string
                           },
"prayer_request_admits_reader":
{ Args: { "_audience": Database["public"]['Enums']["prayer_audience"],"_author_id": string,"_group_id": string,"_prayer_team_id": string,"_viewer": string }; Returns: boolean
                           },
"prayer_request_hidden_author":
{ Args: { "_request_id": string }; Returns: string
                           },
"prayer_request_visible_author":
{ Args: { "_request_id": string }; Returns: string
                           },
"profile_directory_email":
{ Args: { "_profile_id": string }; Returns: string
                           },
"profile_photo_key":
{ Args: { "_org": string,"_profile": string,"_url": string }; Returns: string
                           },
"profile_photo_version":
{ Args: { "_key": string }; Returns: string
                           },
"provision_organization":
{ Args: { "_name": string,"_owner_email": string }; Returns: string
                           },
"push_devices_signed_in":
{ Args: { "_org_id": string,"_tokens": (string)[] }; Returns: string[]
                           },
"queued_emails_due":
{ Args: { "_limit": number,"_now": string,"_org_id": string,"_stale_before": string }; Returns: {
              "id": string
            }[]
                           },
"queued_event_emails_prune":
{ Args: { "_org_id": string }; Returns: number
                           },
"records_add_suggested_child":
{ Args: { "_suggestion_id": string }; Returns: string
                           },
"records_anniversary_connection":
{ Args: { "_family_id": string,"_org_id": string }; Returns: string
                           },
"records_apply_copy":
{ Args: { "_expected": Json,"_filled": (string)[],"_grade": Json,"_household": Json,"_org_id": string,"_profile": Json,"_profile_id": string,"_values": Json }; Returns: string
                           },
"records_apply_household_copy":
{ Args: { "_connection_id": string,"_expected": Json,"_family_id": string,"_household": Json,"_org_id": string,"_values": Json }; Returns: string
                           },
"records_confirm_household":
{ Args: { "_confirmed_by": string,"_org_id": string,"_suggestion_id": string }; Returns: string
                           },
"records_dismiss_suggested_child":
{ Args: { "_suggestion_id": string }; Returns: undefined
                           },
"records_edit_state":
{ Args: { "_church_value": Json,"_columns": (string)[],"_new": Json }; Returns: string
                           },
"records_field_columns":
{ Args: { "_field": string }; Returns: (string)[]
                           },
"records_intake_accept":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: string
                           },
"records_intake_claim":
{ Args: { "_accept_id": string,"_org_id": string,"_profile_id": string }; Returns: string
                           },
"records_intake_consent":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: string
                           },
"records_intake_withdraw":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: string
                           },
"records_is_empty":
{ Args: { "_value": Json }; Returns: boolean
                           },
"records_live_anniversary_households":
{ Args: { "_org_id": string }; Returns: {
              "family_id": string
            }[]
                           },
"records_live_copied_count":
{ Args: { "_org_id": string }; Returns: number
                           },
"records_live_hide":
{ Args: { "_field": string,"_hidden": boolean }; Returns: undefined
                           },
"records_live_only_field":
{ Args: { "_field": string }; Returns: boolean
                           },
"records_person_lock":
{ Args: { "_org_id": string,"_profile_id": string }; Returns: undefined
                           },
"records_pick":
{ Args: { "_columns": (string)[],"_row": Json }; Returns: Json
                           },
"records_replace_household_suggestions":
{ Args: { "_connection_id": string,"_org_id": string,"_suggestions": Json }; Returns: number
                           },
"records_save_children_setting":
{ Args: { "_on": boolean,"_org_id": string,"_updated_by": string }; Returns: string
                           },
"records_save_connection":
{ Args: { "_base_url": string,"_connected_by": string,"_key_ciphertext": string,"_key_hint": string,"_org_id": string,"_provider": string }; Returns: undefined
                           },
"records_save_field_settings":
{ Args: { "_org_id": string,"_settings": Json,"_updated_by": string }; Returns: string
                           },
"records_save_mode":
{ Args: { "_mode": string,"_org_id": string,"_updated_by": string }; Returns: Json
                           },
"records_sync_child_suggestions":
{ Args: { "_children": Json,"_connection_id": string,"_external_family_id": string,"_family_id": string,"_org_id": string }; Returns: number
                           },
"register_push_device":
{ Args: { "p_platform": string,"p_token": string }; Returns: undefined
                           },
"report_dismiss":
{ Args: { "_report_id": string }; Returns: undefined
                           },
"report_photo_reviewable":
{ Args: { "_report_id": string }; Returns: boolean
                           },
"report_photo_uploadable":
{ Args: { "_file": string,"_report_id": string }; Returns: boolean
                           },
"report_readable":
{ Args: { "_report_id": string }; Returns: boolean
                           },
"report_remove_message":
{ Args: { "_report_id": string }; Returns: undefined
                           },
"review_group_access_request":
{ Args: { "_approve": boolean,"_group_id": string,"_request_id": string }; Returns: {
              "email": string,"group_id": string,"group_name": string,"name": string,"org_id": string,"outcome": string
            }[]
                           },
"review_group_join_request":
{ Args: { "_approve": boolean,"_request_id": string }; Returns: string
                           },
"role_change_record":
{ Args: { "_change": string,"_group_id": string,"_org_id": string,"_permission": Database["public"]['Enums']["group_permission"],"_profile_id": string,"_recorded_actor": string }; Returns: undefined
                           },
"role_change_record_team":
{ Args: { "_change": string,"_group_id": string,"_org_id": string,"_permission": Database["public"]['Enums']["group_permission"],"_profile_id": string,"_recorded_actor": string,"_team_id": string }; Returns: undefined
                           },
"rsvp_answer_set":
{ Args: { "_childcare_kids"?: number,"_event_id": string,"_note"?: string,"_occurrence_date": string,"_others_adults"?: number,"_others_choices"?: Json,"_others_kids"?: number,"_people"?: Json,"_profile_ids": (string)[],"_short_answers"?: Json,"_status": string }; Returns: undefined
                           },
"rsvp_set":
{ Args: { "_event_id": string,"_occurrence_date": string,"_status"?: string }; Returns: string
                           },
"rsvp_set_every_date":
{ Args: { "_childcare_kids"?: number,"_event_id": string,"_note"?: string,"_others_adults"?: number,"_others_choices"?: Json,"_others_kids"?: number,"_people"?: Json,"_profile_ids": (string)[],"_saves_words"?: boolean,"_short_answers"?: Json,"_status"?: string }; Returns: {
              "occurrence_date": string,"spots_left": number,"starts_at": string
            }[]
                           },
"rsvp_set_for":
{ Args: { "_childcare_kids"?: number,"_event_id": string,"_occurrence_date": string,"_others_adults"?: number,"_others_kids"?: number,"_profile_ids": (string)[],"_status"?: string }; Returns: undefined
                           },
"sees_team_dates":
{ Args: { "_team_id": string }; Returns: boolean
                           },
"serving_menu_groups":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"serving_reminder_claim":
{ Args: { "_org_id": string,"_send_date": string,"_service_date": string,"_team_ids": (string)[] }; Returns: {
              "email": string,"email_on": boolean,"first_name": string,"has_login": boolean,"preferred_name": string,"profile_id": string,"push_on": boolean,"team_id": string,"was_pushed": boolean
            }[]
                           },
"serving_reminder_passes_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"serving_signup_apply":
{ Args: { "_actor_id": string,"_attendee_ids": (string)[],"_group_id": string,"_service_date": string }; Returns: {
              "created": boolean,"signup_id": string,"signup_org_id": string
            }[]
                           },
"serving_signup_assign":
{ Args: { "_attendee_ids": (string)[],"_service_date": string,"_team_id": string }; Returns: {
              "signup_id": string,"signup_org_id": string
            }[]
                           },
"serving_signup_change":
{ Args: { "_attendee_ids": (string)[],"_signup_id": string }; Returns: {
              "added": number,"removed": number
            }[]
                           },
"serving_signup_create":
{ Args: { "_attendee_ids": (string)[],"_group_id": string,"_service_date": string }; Returns: {
              "created": boolean,"signup_id": string,"signup_org_id": string
            }[]
                           },
"serving_signup_reassign":
{ Args: { "_attendee_ids": (string)[],"_signup_id": string }; Returns: {
              "added": number,"removed": number
            }[]
                           },
"serving_team_access":
{ Args: { "_group_id": string }; Returns: {
              "can_answer": boolean,"can_open": boolean,"on_team": boolean,"request_asked_at": string,"sees_dates": boolean,"signups_on": boolean,"team_id": string
            }[]
                           },
"serving_team_email_count":
{ Args: { "_team_id": string }; Returns: number
                           },
"serving_team_note":
{ Args: { "_team_id": string }; Returns: {
              "note": string,"sender_first_name": string,"sender_last_name": string,"sender_preferred_name": string,"sender_suffix": string,"sent_at": string
            }[]
                           },
"setup_households":
{ Args: { "_last_name": string,"_limit"?: number }; Returns: {
              "can_link": boolean,"family_name": string,"first_name": string,"household_id": string,"in_family": boolean,"last_name": string,"person_id": string,"preferred_name": string,"relationship": string,"suffix": string
            }[]
                           },
"shares_group_with":
{ Args: { "_profile_id": string }; Returns: boolean
                           },
"shares_group_with_household":
{ Args: { "_family_id": string }; Returns: boolean
                           },
"sign_in_state":
{ Args: { "_profile_id": string,"_session_id": string }; Returns: string
                           },
"social_profile_links":
{ Args: { "_profiles": Json }; Returns: Json
                           },
"social_profiles_valid":
{ Args: { "_profiles": Json }; Returns: boolean
                           },
"storage_cleanup_pending_settle":
{ Args: { "_org_id": string }; Returns: number
                           },
"supper_address_party_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_food_note_party_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_my_party_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_my_party_profile_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_my_table_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_party_create":
{ Args: { "_profile_ids": (string)[],"_rotation_id": string }; Returns: string
                           },
"supper_party_unavailable_dates_replace":
{ Args: { "_party_id": string,"_rotation_date_ids": (string)[] }; Returns: number
                           },
"supper_reminder_claim":
{ Args: { "_host_party_id": string,"_org_id": string,"_starts_at": string,"_supper_date": string,"_supper_id": string }; Returns: {
              "email": string,"email_on": boolean,"first_name": string,"preferred_name": string,"profile_id": string,"push_on": boolean,"was_pushed": boolean
            }[]
                           },
"supper_reminder_passes_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"supper_reply_lock":
{ Args: { "_supper_id": string }; Returns: boolean
                           },
"supper_rotation_dates_replace":
{ Args: { "_rotation_id": string,"_starts_at": (string)[] }; Returns: number
                           },
"supper_seat_signatures":
{ Args: { "_org_id": string,"_rotation_id": string }; Returns: Json
                           },
"supper_signup_window_open":
{ Args: { "_rotation_id": string }; Returns: boolean
                           },
"supper_tablemate_party_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"supper_tables_publish":
{ Args: { "_draft"?: Json,"_rotation_id": string }; Returns: {
              "profile_id": string
            }[]
                           },
"team_about_save":
{ Args: { "_about": string,"_team_id": string }; Returns: undefined
                           },
"team_chat_set":
{ Args: { "_on": boolean,"_team_id": string }; Returns: undefined
                           },
"team_couple_households":
{ Args: { "_team_id": string }; Returns: {
              "family_id": string
            }[]
                           },
"team_has_reading":
{ Args: { "_org_id": string,"_team_id": string }; Returns: boolean
                           },
"team_item_delete":
{ Args: { "_item_id": string }; Returns: undefined
                           },
"team_item_rename":
{ Args: { "_item_id": string,"_title": string }; Returns: undefined
                           },
"team_items_reorder":
{ Args: { "_ids": (string)[],"_team_id": string }; Returns: undefined
                           },
"team_join_notices_claim":
{ Args: { "_limit": number,"_org_id": string,"_skip"?: (string)[] }; Returns: Json
                           },
"team_join_notices_mark":
{ Args: { "_email_after"?: string,"_ids": (string)[],"_org_id": string,"_state": string }; Returns: undefined
                           },
"team_join_notices_prune":
{ Args: { "_org_id": string }; Returns: number
                           },
"team_join_request_answer":
{ Args: { "_approve": boolean,"_request_id": string }; Returns: string
                           },
"team_join_request_ask":
{ Args: { "_team_id": string }; Returns: string
                           },
"team_join_request_cancel":
{ Args: { "_asked_at": string,"_team_id": string }; Returns: undefined
                           },
"team_join_requests_waiting":
{ Args: { "_group_id": string }; Returns: {
              "asked_at": string,"profile_id": string,"request_id": string,"team_id": string
            }[]
                           },
"team_link_add":
{ Args: { "_team_id": string,"_title": string,"_url": string }; Returns: string
                           },
"team_page_lock":
{ Args: { "_team_id": string }; Returns: string
                           },
"team_pdf_add":
{ Args: { "_item_id": string,"_org_id": string,"_team_id": string,"_title": string }; Returns: undefined
                           },
"team_request_approvers":
{ Args: { "_team_id": string }; Returns: string[]
                           },
"team_requests_readable":
{ Args: { "_profile_id": string,"_team_id": string }; Returns: boolean
                           },
"team_requests_set":
{ Args: { "_on": boolean,"_team_id": string }; Returns: undefined
                           },
"unlisted_household_ids":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"unregister_push_device":
{ Args: { "p_token": string }; Returns: undefined
                           },
"usage_count_record":
{ Args: { "_kind": string,"_pattern": string }; Returns: boolean
                           },
"usage_count_totals":
{ Args: { "_days": number,"_org_id": string }; Returns: {
              "kind": string,"pattern": string,"total": number
            }[]
                           },
"usage_counts_prune":
{ Args: { "_before": string,"_limit": number,"_org_id": string }; Returns: number
                           },
"usage_page_patterns":
{ Args: Record<PropertyKey, never>; Returns: (string)[]
                           },
"viewer_blocked":
{ Args: { "_author": string,"_viewer": string }; Returns: boolean
                           },
"visible_family_links":
{ Args: Record<PropertyKey, never>; Returns: {
              "child_first_name": string,"child_gender": string,"child_id": string,"child_last_name": string,"child_preferred_name": string,"child_suffix": string,"parent_first_name": string,"parent_id": string,"parent_last_name": string,"parent_preferred_name": string,"parent_suffix": string
            }[]
                           }
          }
          Enums: {
            "group_permission": "members"|"calendar"|"announcements"|"lessons"|"teams"|"supper_club"|"prayer"|"giving","org_domain_status": "pending"|"verified"|"failed"|"removing","org_status": "active"|"suspended","prayer_audience": "group"|"prayer_team","records_failure": "unauthorized"|"not_found"|"unreachable"|"not_provider"|"rejected","records_intake_state": "consented"|"withdrawn"|"sending"|"sent"|"failed"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "group_permission": ["members", "calendar", "announcements", "lessons", "teams", "supper_club", "prayer", "giving"],"org_domain_status": ["pending", "verified", "failed", "removing"],"org_status": ["active", "suspended"],"prayer_audience": ["group", "prayer_team"],"records_failure": ["unauthorized", "not_found", "unreachable", "not_provider", "rejected"],"records_intake_state": ["consented", "withdrawn", "sending", "sent", "failed"]
          }
        }
} as const
