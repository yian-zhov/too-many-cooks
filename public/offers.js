// What stands below a prompt: its translation and the button that reports it. Each change has its own translations,
// so those of a prompt that was taken down can be thrown away without the others.
export function createOffers({ translator, flag }) {
  const kept = new Map(); // rev -> { job, translation }

  return {
    // `prompt` is the element with the words of `row`.
    below(rev, prompt, row) {
      if (!kept.has(rev)) kept.set(rev, { job: row.job, translation: translator() });
      const el = kept.get(rev).translation(rev, prompt);
      el.append(flag({ kind: "job", id: row.job, text: row.prompt }, prompt));
      return el;
    },
    forget({ went }) { for (const [rev, { job }] of kept) if (went.has(job)) kept.delete(rev); },
  };
}
