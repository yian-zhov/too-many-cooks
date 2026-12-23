// What the model writes down about a piece for whoever changes it next. It is kept with each version, so an old version
// comes back with its own notes. The page never shows it, but the browser of whoever asks for a change gets it as part of the
// question for the model. It is a stranger's text like any other.
export const NOTE_LIMITS = { is: 120, keep: 400, open: 250 }; // characters

// `raw` is what the model wrote, if anything. What it leaves out stays as it was.
export function mergeNotes(raw, old) {
  return Object.fromEntries(Object.entries(NOTE_LIMITS).map(([key, most]) => (
    [key, typeof raw?.[key] === "string" ? raw[key].trim().slice(0, most) : old?.[key] ?? ""])));
}
