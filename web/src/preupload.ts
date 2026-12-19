// Local files remain the source of truth until the explicit publish succeeds.
// Queue one photo at a time so selecting nine doesn't start nine decoders.
export class Preuploads {
  private tail: Promise<void> = Promise.resolve();
  private items = new Map<
    string,
    { abort: AbortController; ticket?: string; cancelID?: string }
  >();
  constructor(private csrf: string) {}
  add(key: string, file: File) {
    const item = {
      abort: new AbortController(),
      cancelID: undefined as string | undefined,
      ticket: undefined as string | undefined,
    };
    this.items.set(key, item);
    this.tail = this.tail.then(async () => {
      if (item.abort.signal.aborted) return;
      const timeout = window.setTimeout(() => item.abort.abort(), 90000);
      try {
        const body = new FormData();
        body.append("photo", file);
        item.cancelID = crypto.randomUUID();
        const r = await fetch("/api/stage", {
          method: "POST",
          headers: { "X-CSRF": this.csrf, "X-Upload-ID": item.cancelID },
          body,
          signal: item.abort.signal,
        });
        if (!r.ok) return;
        const { ticket } = await r.json();
        if (typeof ticket !== "string") return;
        if (this.items.get(key) !== item) this.discard([ticket]);
        else item.ticket = ticket;
      } catch {
        // A failed preupload falls back to the regular multipart publish.
      } finally {
        clearTimeout(timeout);
        if (!item.ticket && item.cancelID && this.items.get(key) === item) {
          this.discard([item.cancelID]);
          item.cancelID = undefined;
        }
      }
    });
  }
  async ready() {
    await this.tail;
  }
  ticket(key: string) {
    return this.items.get(key)?.ticket;
  }
  remove(key: string) {
    const item = this.items.get(key);
    if (!item) return;
    this.items.delete(key);
    item.abort.abort();
    const id = item.ticket ?? item.cancelID;
    if (id) this.discard([id]);
  }
  clear = (committed = false) => {
    const tickets: string[] = [];
    for (const item of this.items.values()) {
      item.abort.abort();
      const id = item.ticket ?? item.cancelID;
      if (id) tickets.push(id);
    }
    this.items.clear();
    if (!committed && tickets.length) this.discard(tickets);
  };
  private discard(tickets: string[]) {
    void fetch("/api/discard", {
      method: "POST",
      headers: { "X-CSRF": this.csrf, "Content-Type": "application/json" },
      body: JSON.stringify({ tickets }),
      keepalive: true,
    }).catch(() => {
      /* Expiry also runs on the server. */
    });
  }
}
