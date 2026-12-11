"""Ambil firmware terbaru dari GitHub Releases tiap device, lalu susun folder _site untuk GitHub Pages."""
import json, os, re, shutil, sys, urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "_site")
TOKEN = os.environ.get("GITHUB_TOKEN", "")


def gh_api(path):
    req = urllib.request.Request("https://api.github.com" + path, headers={
        "Accept": "application/vnd.github+json", "User-Agent": "flasher-build",
        **({"Authorization": f"Bearer {TOKEN}"} if TOKEN else {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def download(url, dest):
    req = urllib.request.Request(url, headers={"Accept": "application/octet-stream", "User-Agent": "flasher-build",
                                               **({"Authorization": f"Bearer {TOKEN}"} if TOKEN else {})})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        shutil.copyfileobj(r, f)


def main():
    cfg = json.load(open(os.path.join(ROOT, "devices.json"), encoding="utf-8"))
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(os.path.join(ROOT, "site"), OUT)
    # ESP Web Tools di-host sendiri (hasil npm install di workflow), fallback ke CDN di index.html
    ewt = os.environ.get("EWT_DIR")
    if ewt and os.path.isdir(ewt):
        shutil.copytree(ewt, os.path.join(OUT, "vendor", "esp-web-tools"))
        print("[OK] ESP Web Tools disalin ke vendor/")
    os.makedirs(os.path.join(OUT, "manifests"), exist_ok=True)
    catalog = {k: v for k, v in cfg.items() if k != "devices"}
    catalog["devices"] = []
    failed = 0
    for d in cfg["devices"]:
        entry = dict(d)
        try:
            tag = d.get("tag", "latest")
            rel = gh_api(f"/repos/{d['repo']}/releases/" + f"tags/{tag}")
            asset = next(a for a in rel["assets"] if a["name"] == d["asset"])
            fw_dir = os.path.join(OUT, "firmware", d["id"])
            os.makedirs(fw_dir, exist_ok=True)
            download(asset["url"], os.path.join(fw_dir, d["asset"]))
            version = rel.get("name") or rel.get("tag_name")
            m = re.search(r"\(([0-9a-f]{7,})\)", version)
            if m:
                version = m.group(1)
            updated = asset.get("updated_at") or rel.get("published_at")
            manifest = {
                "name": d["name"],
                "version": version,
                "new_install_prompt_erase": True,
                "new_install_improv_wait_time": 0,
                "builds": [{
                    "chipFamily": d["chip"],
                    "parts": [{"path": f"../firmware/{d['id']}/{d['asset']}", "offset": d.get("offset", 0)}],
                }],
            }
            json.dump(manifest, open(os.path.join(OUT, "manifests", f"{d['id']}.json"), "w"), indent=2)
            entry.update(version=version, updated=updated, size=asset["size"],
                         manifest=f"manifests/{d['id']}.json",
                         download=f"firmware/{d['id']}/{d['asset']}", ok=True)
            print(f"[OK] {d['id']}: {version} ({asset['size']} bytes)")
        except Exception as e:  # device tetap tampil, tapi tombol install dimatikan
            failed += 1
            entry.update(ok=False, error=str(e))
            print(f"[GAGAL] {d['id']}: {e}", file=sys.stderr)
        catalog["devices"].append(entry)
    catalog["built_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    json.dump(catalog, open(os.path.join(OUT, "catalog.json"), "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    if failed == len(cfg["devices"]):
        sys.exit("Semua firmware gagal diambil")


if __name__ == "__main__":
    main()
