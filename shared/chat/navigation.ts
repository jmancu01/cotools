// The view belongs to a Chrome tab. A running turn keeps its own immutable target.
export const tabKey = (id: number) => "chatTab:" + id;

export type TabChoice = {
  host: string;
  id?: string;
  key?: string;
  access?: "full" | "restricted";
};

export async function tabChoice(tabId: number, host: string) {
  const key = tabKey(tabId);
  const saved = (await browser.storage.session.get(key))[key] as
    TabChoice | undefined;
  return saved?.host === host ? saved : undefined;
}
