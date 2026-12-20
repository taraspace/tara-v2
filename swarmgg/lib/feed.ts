export type FeedMode = "for_you" | "following";

export type FeedUser = {
  id: string;
  email: string | null;
  name: string | null;
} | null;

export type FeedArtifact = {
  id: string;
  slug: string;
  title: string;
  caption: string;
  tags: string[];
  kind: string;
  accent: string;
  audio_enabled: boolean;
  /** Who sees it: everyone, people who follow the author, or only the author. */
  audience?: "public" | "followers" | "private";
  created_at: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  author_accent: string;
  like_count: number;
  comment_count: number;
  liked: boolean;
  saved: boolean;
  following: boolean;
  variant_ready: boolean;
};

export type FeedComment = {
  id: string;
  body: string;
  created_at: string;
  author_id: string;
  author_handle: string;
  author_name: string;
  author_accent: string;
};

export type SearchCreator = {
  id: string;
  handle: string;
  display_name: string;
  accent: string;
  artifact_count: number;
  follower_count: number;
  following: boolean;
};
