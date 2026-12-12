#!/usr/bin/env python3
"""
Создаёт Cloudflare named tunnel и DNS-запись для Mini App.
Печатает tunnel token (его затем использует `cloudflared service install`).

Требуемый API-токен: Account → Cloudflare Tunnel → Edit,
Zone → DNS → Edit, Zone → Zone → Read.

  python3 cloudflare_setup.py --api-token TOKEN --account-id ID \
      --domain miner.example.com --local-port 3000
"""
import argparse
import json
import sys
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"


def call(method: str, path: str, token: str, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        API + path,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            body = json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")
        raise SystemExit(f"Cloudflare API {exc.code}: {detail}") from exc
    if not body.get("success"):
        raise SystemExit(f"Cloudflare API error: {body.get('errors')}")
    return body["result"]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-token", required=True)
    parser.add_argument("--account-id", required=True)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--local-port", default="3000")
    parser.add_argument("--tunnel-name", default="twitch-miner-panel")
    args = parser.parse_args()

    zones = call("GET", "/zones?per_page=50", args.api_token)
    zone = next(
        (z for z in zones if args.domain == z["name"] or args.domain.endswith("." + z["name"])),
        None,
    )
    if not zone:
        raise SystemExit(f"Не найден zone в Cloudflare для домена {args.domain}")

    tunnel = call(
        "POST",
        f"/accounts/{args.account_id}/cfd_tunnel",
        args.api_token,
        {"name": args.tunnel_name, "config_src": "cloudflare"},
    )
    tunnel_id = tunnel["id"]

    call(
        "PUT",
        f"/accounts/{args.account_id}/cfd_tunnel/{tunnel_id}/configurations",
        args.api_token,
        {
            "config": {
                "ingress": [
                    {
                        "hostname": args.domain,
                        "service": f"http://localhost:{args.local_port}",
                    },
                    {"service": "http_status:404"},
                ]
            }
        },
    )

    call(
        "POST",
        f"/zones/{zone['id']}/dns_records",
        args.api_token,
        {
            "type": "CNAME",
            "name": args.domain,
            "content": f"{tunnel_id}.cfargotunnel.com",
            "proxied": True,
        },
    )

    print(tunnel["token"])


if __name__ == "__main__":
    main()
