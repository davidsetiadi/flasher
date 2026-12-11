# Web Flasher

Flash firmware ESP32 / ESP32-C3 / S2 / S3 / C6 / H2 / ESP8266 **apa saja** langsung dari browser (Chrome/Edge desktop), memakai [esptool-js](https://github.com/espressif/esptool-js).

**Link:** https://davidsetiadi.github.io/flasher/

## Fitur

- **Connect** mendeteksi chip, fitur, MAC, dan ukuran flash secara otomatis.
- **File dari komputer**: tarik satu atau beberapa file `.bin`. Offset ditebak otomatis dari isi dan nama file, dan bisa diubah manual:
  - merged/factory di `0x0`
  - bootloader di `0x0` (ESP32/S2: `0x1000`)
  - partitions di `0x8000`
  - boot_app0 di `0xe000`
  - aplikasi di `0x10000`
- Peringatan muncul kalau offset saling menimpa, atau kalau firmware dibuat untuk chip yang berbeda dari board yang terhubung.
- **Katalog**: firmware siap pakai dari repo-repo saya (lihat `devices.json`).
- Tersedia instal bersih (erase all), erase flash saja, dan reset board.
- **Serial monitor**: pilih baud, kirim teks, reset, dan simpan log.

## Cara kerja

- `site/` berisi halaman flasher (`index.html` dan `app.js`). esptool-js disimpan di `site/vendor/` supaya tidak bergantung pada CDN.
- Workflow `Deploy flasher` mengunduh `.bin` terbaru dari GitHub Releases setiap repo di `devices.json` ke dalam katalog, lalu mendeploy ke GitHub Pages.
- Workflow ini berjalan saat ada push ke `main`, dijalankan manual, terjadwal tiap 3 jam, atau dipicu `repository_dispatch` (`firmware-updated`).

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
