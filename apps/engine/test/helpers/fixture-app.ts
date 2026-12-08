import http from 'node:http';

/**
 * A tiny app the UI tests drive, served on a random loopback port.
 * It has the things that break UI tests in practice: client-side updates,
 * a delayed element, a console error, a failed request and a form.
 */
export interface FixtureApp {
  url: string;
  close: () => Promise<void>;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Invoice book</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <header><h1>Invoice book</h1></header>
  <main>
    <p id="status">Nothing selected yet.</p>
    <form id="search-form">
      <label for="search">Search invoices</label>
      <input id="search" name="search" placeholder="Search invoices" />
      <button type="submit" id="search-button">Search</button>
    </form>
    <label><input type="checkbox" id="paid-only" /> Paid only</label>
    <label for="status-level">Status</label>
    <select id="status-level">
      <option value="all">All</option>
      <option value="open">Open</option>
      <option value="paid">Paid</option>
    </select>
    <button id="add">Add invoice</button>
    <button id="break">Break the page</button>
    <ul id="invoices">
      <li data-state="open">INV-1 Acme</li>
      <li data-state="paid">INV-2 Globex</li>
    </ul>
    <div id="late"></div>
    <button id="late-action">Load late content</button>
    <div id="late-area"></div>
  </main>
  <script>
    const status = document.getElementById('status');
    const list = document.getElementById('invoices');
    let added = 0;

    document.getElementById('add').addEventListener('click', () => {
      added += 1;
      const item = document.createElement('li');
      item.textContent = 'INV-' + (2 + added) + ' Added Co';
      item.dataset.state = 'open';
      list.appendChild(item);
      status.textContent = 'Added invoice ' + (2 + added) + '.';
    });

    document.getElementById('break').addEventListener('click', () => {
      setTimeout(() => { throw new Error('intentional boom'); }, 0);
    });

    document.getElementById('search-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const query = document.getElementById('search').value.toLowerCase();
      let visible = 0;
      for (const row of list.querySelectorAll('li')) {
        const match = row.textContent.toLowerCase().includes(query);
        row.classList.toggle('hidden', !match);
        if (match) visible += 1;
      }
      status.textContent = visible + ' result' + (visible === 1 ? '' : 's') + ' for "' + query + '".';
    });

    document.getElementById('status-level').addEventListener('change', (event) => {
      status.textContent = 'Filter: ' + event.target.value + '.';
    });

    document.getElementById('late-action').addEventListener('click', () => {
      setTimeout(() => {
        const area = document.getElementById('late-area');
        area.innerHTML = '<strong>Late content ready</strong>';
      }, 400);
    });

    // A failed request the agent should see in ui_logs.
    fetch('/missing-endpoint').catch(() => {});
    localStorage.setItem('fixture-ready', 'yes');
  </script>
</body>
</html>`;

export async function startFixtureApp(): Promise<FixtureApp> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/missing-endpoint') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"missing"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
