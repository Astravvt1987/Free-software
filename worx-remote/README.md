# Worx Remote

Remote desktop for Windows, built on [RustDesk](https://rustdesk.com) (open source, AGPL-3.0). You run your own server, so connections go through your own machine and not a third party's.

This is the unmodified RustDesk app, pre-set to use your server. It is not a rewrite or a rebranded copy: RustDesk's name and icon stay on it, and its source is at https://github.com/rustdesk/rustdesk.

## 1. Run the server (once, on your NAS)

1. Copy `docker-compose.yml` into a new Docker Compose resource in Coolify (or run `docker compose up -d` in a folder containing it).
2. Give the server a name that points at your home connection, for example `remote.psdigitalworx.co.uk` (a normal DNS A record to your public IP, or your DDNS name).
3. On your router, forward these ports to the NAS: **TCP 21115, 21116, 21117** and **UDP 21116**. Allow the same ports in the NAS firewall if it has one.
4. After it starts, open `data/id_ed25519.pub` in the server's data folder. The text inside is your **public key**. Keep the `data` folder backed up.

## 2. Install on each Windows computer

Either run the script in PowerShell:

```
.\Install-WorxRemote.ps1 -Server remote.psdigitalworx.co.uk -Key "YOUR_PUBLIC_KEY"
```

or do it by hand: download the Windows installer from https://github.com/rustdesk/rustdesk/releases/latest, rename it to `rustdesk-host=remote.psdigitalworx.co.uk,key=YOUR_PUBLIC_KEY.exe` and run it. If that doesn't take, open RustDesk, go to Settings > Network > ID/Relay server, and enter your server name in **ID server** and **Relay server** and the key in **Key**.

## 3. Use it

Each computer shows an ID and a password. On the computer you are sitting at, type the other computer's ID, press Connect and enter its password. For unattended access, set a permanent password on the computer you want to reach and tick "Enable service" so it runs when nobody is logged in.

## Notes

- Nothing in this folder is compiled or changed from upstream. RustDesk's licence (AGPL-3.0) applies to RustDesk itself.
- The scripts here have not been run on a real Windows computer yet. If a step fails, the manual route above is the reliable one.
- If the NAS is offline, nothing can connect, because your server is the meeting point. Direct connections on the same network still work.
