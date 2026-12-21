export type Database = {
  Tables: {
    sivan_articles: {
      Row: {
        id: number;
        slug: string;
        title: string;
        excerpt: string | null;
        content_md: string | null;
        tags: string[];
        updated_at: string;
      };
      Insert: {
        slug: string;
        title: string;
        excerpt?: string | null;
        content_md?: string | null;
        tags?: string[];
      };
      Update: {
        title?: string;
        excerpt?: string | null;
        content_md?: string | null;
        tags?: string[];
      };
    };
    sivan_feedback: {
      Row: {
        id: number;
        article_slug: string;
        author: string | null;
        content: string;
        created_at: string;
      };
      Insert: {
        article_slug: string;
        author?: string | null;
        content: string;
      };
      Update: never;
    };
  };
  Views: Record<string, never>;
  Functions: Record<string, never>;
};
