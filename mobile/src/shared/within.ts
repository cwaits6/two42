/** What `asked` answers, or `late` when it takes longer than `ms`. The request itself is not stopped. */
export async function within<T, L>(ms: number, asked: PromiseLike<T>, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<L>((resolve) => {
    timer = setTimeout(() => resolve(late), ms);
  });
  try {
    return await Promise.race([asked, waited]);
  } finally {
    clearTimeout(timer);
  }
}
