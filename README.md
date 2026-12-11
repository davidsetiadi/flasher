# Web Flasher

Flash firmware ESP32 langsung dari browser (Chrome/Edge desktop) memakai [ESP Web Tools](https://esphome.github.io/esp-web-tools/).

**Link:** https://davidsetiadi.github.io/flasher/

## Cara kerja

- `devices.json` berisi daftar firmware: repo sumber, tag release, nama file `.bin`, chip, dan offset.
- Workflow `Deploy flasher` mengunduh `.bin` terbaru dari GitHub Releases setiap repo, membuat manifest ESP Web Tools, lalu mendeploy ke GitHub Pages.
- Workflow ini berjalan saat ada push ke `main`, dijalankan manual (Actions → Run workflow), terjadwal tiap 3 jam, atau dipicu `repository_dispatch` (`firmware-updated`) dari repo firmware.

## Menambah firmware baru

Tambahkan entri di `devices.json`:

```json
{
  "id": "nama_unik",
  "name": "Nama Perangkat",
  "description": "Deskripsi singkat",
  "chip": "ESP32-S3",
  "board": "ESP32-S3 DevKit",
  "repo": "davidsetiadi/repo_firmware",
  "tag": "latest",
  "asset": "firmware_factory.bin",
  "offset": 0,
  "after_flash": "Petunjuk setelah flash (opsional)"
}
```

`chip` harus salah satu dari `ESP32`, `ESP32-C2`, `ESP32-C3`, `ESP32-C5`, `ESP32-C6`, `ESP32-H2`, `ESP32-S2`, `ESP32-S3`, atau `ESP8266`. Gunakan file *factory/merged* `.bin` dengan offset `0`.

## Update langsung setelah firmware baru dirilis (opsional)

Tanpa langkah ini, firmware baru tetap ikut terbawa paling lambat 3 jam kemudian. Supaya halaman flasher langsung diperbarui begitu repo firmware selesai build:

1. Buat *fine-grained personal access token* dengan akses ke repo `flasher`, permission **Contents: Read and write**.
2. Simpan token itu sebagai secret `FLASHER_TOKEN` di repo firmware (Settings → Secrets → Actions).
