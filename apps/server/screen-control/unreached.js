// SPDX-License-Identifier: AGPL-3.0-only
// The notify functions may resolve with { reached: false }: then no channel told the person, and the agent has to.
export async function unreached(sent, waitMs = 4000) {
  let timer;
  const result = await Promise.race([Promise.resolve(sent).catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
  clearTimeout(timer);
  return result?.reached === false ? { notAlerted: true } : {};
}
