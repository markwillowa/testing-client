# Serving the game at https://myragnarokonline.site/play/

Apache (Windows, 2.4.71) serves AetherCP at https://myragnarokonline.site, and AetherCP owns
`/play` (the play link and `/play/gm-accounts.json`). testing-client listens on plain HTTP at
127.0.0.1:3338. Apache forwards everything else under `/play/` to testing-client, WebSockets
included, so the game runs at:

    https://myragnarokonline.site/play/applications/pwa/index.html

No new DNS record or certificate is needed: it is the same host and the same certificate.

testing-legacy's `Config.js` works out the `/play/` prefix from the page address, and
testing-client answers `?url` imports relative to the module, so neither needs anything else.

## 1. Apache modules

Make sure these are loaded in `httpd.conf` (uncomment the lines):

```apache
LoadModule proxy_module modules/mod_proxy.so
LoadModule proxy_http_module modules/mod_proxy_http.so
LoadModule proxy_wstunnel_module modules/mod_proxy_wstunnel.so
```

## 2. Proxy rules

Add these inside the existing `<VirtualHost *:443>` for `myragnarokonline.site`
(in `httpd-ssl.conf` or `httpd-vhosts.conf`):

```apache
    # Game (testing-client) under /play/. AetherCP keeps /play itself and the paths marked "!".
    ProxyRequests Off
    # testing-client lets in a socket whose page has the same host, so keep the Host header.
    ProxyPreserveHost On
    # Game sockets stay open for the whole session.
    ProxyTimeout 3600

    # AetherCP routes under /play/ first: one "!" line for each, before the ProxyPass below.
    ProxyPass        /play/gm-accounts.json !

    # Apache 2.4.47+ upgrades /play/ws/... to a WebSocket on the same rule.
    ProxyPass        /play/ http://127.0.0.1:3338/ upgrade=websocket
    ProxyPassReverse /play/ http://127.0.0.1:3338/
```

`/play` without the trailing slash is not matched, so AetherCP's play link keeps working.
If AetherCP has other routes under `/play/...`, add a `ProxyPass <path> !` line for each.

Laravel's rewrite to `index.php` normally lives in `public/.htaccess`, which runs after
`ProxyPass`. If the virtual host itself has `RewriteRule`s that send everything to
`index.php`, add `RewriteCond %{REQUEST_URI} !^/play/` in front of them.

Test the config, then restart Apache:

```
httpd -t
httpd -k restart
```

## 3. testing-client .env on the server

```
CLIENT_PUBLIC_URL=https://myragnarokonline.site
NODE_ENV=production
```

Restart testing-client afterwards.

## 4. AetherCP

Point the play link at the proxied page: `/play` should redirect to
`/play/applications/pwa/index.html` instead of `https://myragnarokonline.site:3338/...`
(Admin > RO Legacy).

`/play/gm-accounts.json` currently returns 404. The game loads it from the same origin now,
so it needs no CORS headers, only the route back.

## 5. Close port 3338

Once `/play/` works, players no longer need port 3338. Remove it from the AWS security group
and Windows Firewall so testing-client is only reachable through Apache.

## Check

- `https://myragnarokonline.site/play` still goes through AetherCP and lands on the game.
- In the browser dev tools (Network > WS), the socket to
  `wss://myragnarokonline.site/play/ws/127.0.0.1:6900` shows status 101 and you can log in.
- `https://myragnarokonline.site/play/gm-accounts.json` is answered by AetherCP, not testing-client.
