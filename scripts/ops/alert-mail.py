#!/usr/bin/env python3
"""健康检查告警邮件发送（仅标准库）。

从 /etc/campus-control-plane.env 读取 SMTP 配置，收件人取 CAMPUS_CP_ALERT_EMAIL（缺省为发件人）。
用法：python3 alert-mail.py --subject "..." --body "..."（或从 stdin 读取正文）。
"""

from __future__ import annotations

import argparse
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

ENV_FILE = os.environ.get("ALERT_ENV_FILE", "/etc/campus-control-plane.env")


def load_env(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(path):
        return values
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--subject", required=True)
    parser.add_argument("--body", default="")
    args = parser.parse_args()

    env = {**load_env(ENV_FILE), **os.environ}
    host = env.get("CAMPUS_CP_SMTP_HOST", "")
    if not host:
        print("SMTP 未配置（缺少 CAMPUS_CP_SMTP_HOST）", file=sys.stderr)
        return 2
    port = int(env.get("CAMPUS_CP_SMTP_PORT", "465"))
    security = env.get("CAMPUS_CP_SMTP_SECURITY", "ssl").lower()
    username = env.get("CAMPUS_CP_SMTP_USERNAME", "")
    password = env.get("CAMPUS_CP_SMTP_PASSWORD", "")
    sender = env.get("CAMPUS_CP_SMTP_FROM", username)
    recipient = env.get("CAMPUS_CP_ALERT_EMAIL", sender)
    body = args.body or sys.stdin.read()

    msg = EmailMessage()
    msg["Subject"] = args.subject
    msg["From"] = sender
    msg["To"] = recipient
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid()
    msg.set_content(body)

    context = ssl.create_default_context()
    if security == "ssl":
        client: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=15, context=context)
    else:
        client = smtplib.SMTP(host, port, timeout=15)
    try:
        client.ehlo()
        if security == "starttls":
            client.starttls(context=context)
            client.ehlo()
        if username:
            client.login(username, password)
        client.send_message(msg)
    finally:
        try:
            client.quit()
        except Exception:
            pass
    print(f"alert mail sent to {recipient}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
