import { errorText } from "@/lib/api";

/**
 * Loads sound or video and keeps it going. A Space file's address ends after about ten minutes, so when one stops
 * working a fresh one takes over at the same place. Returns what stops it and lets the file go.
 */
export function keepPlaying(media: HTMLMediaElement, first: string, fresh: () => Promise<string>, onProblem: (problem: string) => void) {
  let over = false;
  // Kept here because a browser may pause by itself just before it says the address stopped working.
  let playing = false;
  let resume: { at: number; rate: number } | null = null;
  // Where it last broke: breaking there again with a new address means the file itself cannot be played.
  let broke: number | null = null;

  const onError = () => {
    if (over) return;
    const at = resume?.at ?? media.currentTime;
    if (broke !== null && Math.abs(at - broke) < 1) { onProblem("This browser can't play this file."); return; }
    broke = at;
    resume = { at, rate: media.playbackRate };
    fresh().then((url) => {
      if (over) return;
      media.src = url;
      // Refused when the browser wants a tap first: the controls are there for it.
      if (playing) media.play().catch(() => undefined);
    }, (failure) => { if (!over) onProblem(errorText(failure)); });
  };
  const onMetadata = () => {
    if (!resume) return;
    media.currentTime = resume.at;
    media.playbackRate = resume.rate;
    resume = null;
  };
  const onPlay = () => { playing = true; };
  const onPause = () => { if (!media.error) playing = false; };

  media.addEventListener("error", onError);
  media.addEventListener("loadedmetadata", onMetadata);
  media.addEventListener("play", onPlay);
  media.addEventListener("pause", onPause);
  media.src = first;
  return () => {
    over = true;
    media.removeEventListener("error", onError);
    media.removeEventListener("loadedmetadata", onMetadata);
    media.removeEventListener("play", onPlay);
    media.removeEventListener("pause", onPause);
    letGo(media);
  };
}

/** Closes what a player is reading. A browser has few connections to one address, and a player taken off the page keeps
 * its own for a while otherwise. */
export function letGo(media: HTMLMediaElement) {
  media.pause();
  media.removeAttribute("src");
  media.load();
}
