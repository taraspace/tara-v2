import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function hashSeed(value: string) {
  return value.split("").reduce((accumulator, character) => {
    return (accumulator * 31 + character.charCodeAt(0)) | 0;
  }, 7);
}

function pick<T>(items: T[], seed: number) {
  return items[Math.abs(seed) % items.length];
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    artifactId?: string;
  };

  if (!body.artifactId) {
    return NextResponse.json(
      { error: "Artifact id is required." },
      { status: 400 },
    );
  }

  const { data: artifact, error: artifactError } = await supabase
    .from("artifacts")
    .select(
      "id, title, caption, tags, kind, accent, audio_enabled, source, author_id",
    )
    .eq("id", body.artifactId)
    .maybeSingle();

  if (artifactError || !artifact) {
    return NextResponse.json({ error: "Artifact not found." }, { status: 404 });
  }

  if (artifact.source !== "prompt") {
    const { data: follow } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("follower_id", user.id)
      .eq("following_id", artifact.author_id)
      .maybeSingle();

    if (!follow) {
      return NextResponse.json(
        { error: "Follow the creator to generate this artifact." },
        { status: 403 },
      );
    }
  }

  const [personaResult, profileResult] = await Promise.all([
    supabase
      .from("personas")
      .select("display_name, handle, bio, vibe, tone, interests")
      .eq("profile_id", user.id)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("handle, display_name")
      .eq("id", user.id)
      .maybeSingle(),
  ]);

  const persona = personaResult.data;
  const profile = profileResult.data;
  const viewerName = persona?.display_name ?? profile?.display_name ?? "you";
  const viewerHandle = persona?.handle ?? profile?.handle ?? "you";
  const viewerVibe = persona?.vibe ?? "curious";
  const viewerTone = persona?.tone ?? "playful";
  const interest =
    persona?.interests?.[0] ?? artifact.tags[0] ?? "the thing you just saw";

  const seed = hashSeed(`${artifact.id}:${user.id}`);
  const titlePrefix = pick(
    ["Quiet", "Low", "Night", "Soft", "Open"],
    seed,
  );
  const titleSuffix = pick(
    ["for your orbit", "in your feed", "one scroll deep", "on repeat"],
    seed >> 3,
  );
  const title = `${titlePrefix} ${artifact.title} ${titleSuffix}`;
  const caption = `Generated for ${viewerName}: a ${viewerVibe}, ${viewerTone} take on ${interest}, pulled from ${artifact.title}.`;
  let generatedTitle = title;
  let generatedCaption = caption;
  let generatedTags = Array.from(
    new Set([...artifact.tags, viewerVibe, viewerTone].filter(Boolean)),
  );

  const apiKey = process.env.OPENAI_API_KEY;

  if (apiKey) {
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
          temperature: 0.85,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You personalize interface artifact titles and captions for a scroll feed. Return JSON only.",
            },
            {
              role: "user",
              content: `Rewrite this artifact for one viewer.
Return JSON with "title", "caption", and "tags".
Keep the title short and evocative. Keep the caption to one sentence. Do not mention code.

Artifact:
- title: ${artifact.title}
- caption: ${artifact.caption}
- tags: ${artifact.tags.join(", ")}

Viewer:
- name: ${viewerName}
- handle: ${viewerHandle}
- vibe: ${viewerVibe}
- tone: ${viewerTone}
- interest: ${interest}`,
            },
          ],
        }),
      });

      if (response.ok) {
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = payload.choices?.[0]?.message?.content;
        const parsed = content
          ? (JSON.parse(content) as {
              title?: string;
              caption?: string;
              tags?: string[];
            })
          : null;

        if (parsed?.title && parsed?.caption) {
          generatedTitle = parsed.title;
          generatedCaption = parsed.caption;

          if (Array.isArray(parsed.tags) && parsed.tags.length > 0) {
            generatedTags = Array.from(
              new Set([...generatedTags, ...parsed.tags]),
            ).slice(0, 8);
          }
        }
      }
    } catch {
      // Keep the deterministic fallback.
    }
  }

  const variant = {
    artifact_id: artifact.id,
    viewer_id: user.id,
    title: generatedTitle,
    caption: generatedCaption,
    tags: generatedTags,
    kind: artifact.kind,
    accent: artifact.accent,
    audio_enabled: artifact.audio_enabled,
  };

  const { data: inserted, error: insertError } = await supabase
    .from("feed_variants")
    .upsert(variant, {
      onConflict: "artifact_id,viewer_id",
    })
    .select()
    .maybeSingle();

  if (insertError || !inserted) {
    return NextResponse.json(
      { error: insertError?.message ?? "Could not generate variant." },
      { status: 500 },
    );
  }

  return NextResponse.json({ variant: inserted });
}
