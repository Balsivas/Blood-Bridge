/**
 * Lightweight Server-Sent Events (SSE) hub for real-time cross-tab and cross-device state updates.
 */
export class SSEHub {
  constructor() {
    /** @type {Set<{ res: import('node:http').ServerResponse, tabId: string }>} */
    this.clients = new Set();
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) {
        try {
          client.res.write(': ping\n\n');
        } catch {
          this.clients.delete(client);
        }
      }
    }, 25000);
    if (typeof this.heartbeat.unref === 'function') {
      this.heartbeat.unref();
    }
  }

  /**
   * Registers an HTTP response as an SSE listener.
   * @param {import('node:http').ServerResponse} res
   * @param {string} tabId
   * @param {number} rev
   */
  add(res, tabId, rev) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, rev })}\n\n`);

    const client = { res, tabId: String(tabId || '') };
    this.clients.add(client);
    res.on('close', () => {
      this.clients.delete(client);
    });
  }

  /**
   * Broadcasts a state change notification to all connected SSE clients.
   * @param {{ rev: number, sourceTab?: string, reason?: string }} payload
   */
  broadcast(payload) {
    const msg = `event: state\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
    for (const client of this.clients) {
      try {
        client.res.write(msg);
      } catch {
        this.clients.delete(client);
      }
    }
  }

  closeAll() {
    clearInterval(this.heartbeat);
    for (const client of this.clients) {
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
