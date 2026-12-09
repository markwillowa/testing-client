# Serving the game at https://play.myragnarokonline.site

Apache (Windows, 2.4.71) already serves AetherCP at https://myragnarokonline.site.
testing-client listens on plain HTTP at 127.0.0.1:3338. Apache terminates HTTPS for
the `play` subdomain and forwards everything, WebSockets included, to testing-client.
testing-legacy's `Config.js` builds the game-file and socket addresses from the page's
own origin, so it needs no change for this.

## 1. DNS

Add an A record at your DNS provider:

| Name | Type | Value         |
|------|------|---------------|
| play | A    | 52.63.183.124 |

Check it with `nslookup play.myragnarokonline.site`.

## 2. Certificate

The current SSL.com certificate covers only `myragnarokonline.site` and
`www.myragnarokonline.site`. Get one for `play.myragnarokonline.site`, either:

- reissue the SSL.com certificate with `play.myragnarokonline.site` added as a SAN, or
- issue a free Let's Encrypt certificate for the subdomain with win-acme (https://www.win-acme.com/).

Note where the .crt/.key (and chain) files are saved; step 3 needs the paths.

## 3. Apache virtual host

Make sure these modules are loaded in `httpd.conf` (uncomment the lines):

```apache
LoadModule proxy_module modules/mod_proxy.so
LoadModule proxy_http_module modules/mod_proxy_http.so
LoadModule proxy_wstunnel_module modules/mod_proxy_wstunnel.so
LoadModule headers_module modules/mod_headers.so
LoadModule ssl_module modules/mod_ssl.so
```

Add the virtual hosts next to the existing ones for myragnarokonline.site (for example in
`conf/extra/httpd-vhosts.conf` / `httpd-ssl.conf`). Replace the certificate paths.

```apache
<VirtualHost *:80>
    ServerName play.myragnarokonline.site
    Redirect permanent / https://play.myragnarokonline.site/
</VirtualHost>

<VirtualHost *:443>
    ServerName play.myragnarokonline.site

    SSLEngine on
    SSLCertificateFile      "C:/path/to/play.myragnarokonline.site.crt"
    SSLCertificateKeyFile   "C:/path/to/play.myragnarokonline.site.key"
    SSLCertificateChainFile "C:/path/to/chain.crt"

    ProxyRequests Off
    # testing-client lets in a socket whose page has the same host, so keep the Host header.
    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"

    # Game sockets stay open for the whole session.
    ProxyTimeout 3600

    # Apache 2.4.47+ upgrades /ws/... to a WebSocket on the same rule.
    ProxyPass        / http://127.0.0.1:3338/ upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:3338/
</VirtualHost>
```

Test the config, then restart Apache:

```
httpd -t
httpd -k restart
```

## 4. testing-client .env on the server

```
CLIENT_PUBLIC_URL=https://play.myragnarokonline.site
NODE_ENV=production
```

Restart testing-client afterwards.

## 5. AetherCP

- Change the play link so `/play` redirects to
  `https://play.myragnarokonline.site/applications/pwa/index.html` instead of `:3338`
  (Admin > RO Legacy).
- `https://myragnarokonline.site/play/gm-accounts.json` currently returns 404; the GM list in
  testing-legacy's `Config.js` points there. The game page now loads it from another origin
  (the play subdomain), so the response also needs
  `Access-Control-Allow-Origin: https://play.myragnarokonline.site`.

## 6. Close port 3338

Once the subdomain works, players no longer need port 3338. Remove it from the AWS security
group and Windows Firewall so testing-client is only reachable through Apache.

## Check

- `https://play.myragnarokonline.site/applications/pwa/index.html` loads with a padlock.
- In the browser dev tools (Network > WS), the socket to `wss://play.myragnarokonline.site/ws/...`
  shows status 101 and you can log in.
