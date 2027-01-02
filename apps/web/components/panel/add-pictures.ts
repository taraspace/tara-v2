import { errorText } from "@/lib/api";
import { MAX_PICTURES, toPicture } from "@/lib/pictures";
import { usePanelStore } from "@/stores/panel-store";

export const FULL = `A message takes up to ${MAX_PICTURES} pictures.`;

/** Puts chosen files into the panel's pictures and the message. Returns what could not be done. */
export async function addPictureFiles(files: File[]) {
  const { keep, attach } = usePanelStore.getState();
  let problem: string | null = null;
  for (const file of files) {
    try {
      const picture = await toPicture(file, file.name || "Picture");
      keep(picture);
      if (!attach(picture)) problem = FULL;
    } catch (failure) {
      problem = errorText(failure, "That picture could not be read.");
    }
  }
  return problem;
}
