# Vigil Güncelleme Rehberi / Upgrade Guide

Vigil tüm verilerinizi tek bir Docker biriminde (`vigil-data`, konteyner içinde `/data`) tutar:

- `vigil.zova`: İndirdiğiniz ham KAP bildirimlerinin kalıcı arşivi
- `vigil.duckdb`: Arşivden türetilen analiz veritabanı
- `vigil.settings.json`: Seçili dönemler ve isteğe bağlı LLM ayarlarınız

Yeni bir Vigil sürümüne geçerken verilerinizi kaybetmeden yerinde güncelleme (in-place upgrade) yapabilirsiniz.

---

## Türkçe: Güvenli Yerinde Güncelleme

> **Önemli:** Güncelleme sırasında **asla** `docker compose down -v` komutunu kullanmayın. `-v` bayrağı `vigil-data` veri birimini siler ve indirdiğiniz tüm KAP dosyalarını kaldırır.

### 1. Yeni sürüm görüntülerini indirin

Vigil klasöründe terminali (Windows'ta PowerShell / Komut İstemi, macOS veya Linux'ta Terminal) açıp şu komutu çalıştırın:

```bash
docker compose pull
```

### 2. Konteynerleri verileri koruyarak yeniden başlatın

```bash
docker compose up -d
```

Docker mevcut konteynerleri nazikçe durdurur (`stop_grace_period: 40s`), yeni görüntülerle başlatır ve mevcut `vigil-data` veri birimini aynen bağlar.

### 3. Otomatik veri geçişi ve yedekleme (Karar 0009)

Sunucu yeni sürümle açıldığında:

1. **Zova arşivi (`vigil.zova`)**: Eski bir Zova biçimi tespit edilirse sunucu önce yeni biçimde geçici bir dosya oluşturur, her ham dosyanın SHA-256 bütünlüğünü doğrular, eski arşivi `vigil.zova.format-<eski>.bak` olarak yedekler ve yalnızca doğrulama başarılı olursa geçişi tamamlar. Herhangi bir hata olursa eski dosya değişmeden kalır.
2. **DuckDB veritabanı (`vigil.duckdb`)**: Eksik şema geçişleri (migration) otomatik olarak uygulanır ve mevcut kayıtlarınız korunur.
3. **Ayarlar (`vigil.settings.json`)**: Seçtiğiniz dönemler ve LLM ayarlarınız olduğu gibi kalır.

### 4. Güncellemeyi doğrulayın

Tarayıcınızda `http://127.0.0.1:3000` adresini açın veya sağlık kontrolünü doğrulayın:

```bash
docker compose ps
```

`server` servisi `healthy`, `web` servisi `running` durumuna geçtiğinde güncelleme tamamlanmıştır. Yükseltme sonrası sistemin sorunsuz çalıştığından emin olduktan sonra isterseniz `/data` içindeki eski `.bak` yedeğini silebilirsiniz.

### Geri alma (Rollback)

Yeni sürümde beklenmeyen bir sorun yaşarsanız:

1. Servisleri veri birimini silmeden durdurun:
   ```bash
   docker compose down
   ```
2. `docker-compose.yml` içindeki görüntü etiketlerini bir önceki sürüm numarasına (ör. `:0.1.0`) sabitleyin.
3. Veri birimindeki `vigil.duckdb` (varsa `vigil.duckdb.wal`) dosyasını silin. Eski bir Vigil sürümü daha yeni bir sürüm tarafından yükseltilmiş DuckDB şemasını açmayı reddeder; veritabanı Zova arşivinden yeniden oluşturulur.
4. Zova biçimi yükseldiyse, veri birimindeki `vigil.zova.format-<eski>.bak` dosyasını `vigil.zova` olarak geri yükleyin. **Not:** `.bak` yedeği geri yüklendiğinde yükseltme sonrasında indirilmiş olan dosyalar kaybolur (gerektiğinde KAP'tan yeniden indirilebilir).
5. Servisleri yeniden başlatın:
   ```bash
   docker compose up -d
   ```

---

## English: Safe In-Place Upgrade

> **Important:** Never run `docker compose down -v` when upgrading. The `-v` flag deletes the `vigil-data` volume and removes all downloaded KAP files.

### 1. Pull the new images

Open a terminal in your Vigil folder and run:

```bash
docker compose pull
```

### 2. Recreate the containers while keeping your data

```bash
docker compose up -d
```

Docker stops the running containers gracefully (`stop_grace_period: 40s`), starts the new images, and re-attaches the existing `vigil-data` volume unchanged.

### 3. Automatic migration and backup (Decision 0009)

When the upgraded server starts:

1. **Zova archive (`vigil.zova`)**: If an older Zova format is detected, the server migrates into a temporary file, verifies the SHA-256 hash and size of every stored raw file, copies the original file to `vigil.zova.format-<old>.bak`, and swaps it in only after verification passes. If anything fails, the original archive is left untouched.
2. **DuckDB database (`vigil.duckdb`)**: Pending schema migrations run automatically while keeping existing records intact.
3. **Settings (`vigil.settings.json`)**: Your chosen quarters and optional LLM configuration remain untouched.

### 4. Verify the upgrade

Open `http://127.0.0.1:3000` in your browser or check container health:

```bash
docker compose ps
```

Once `server` reports `healthy` and `web` is `running`, the upgrade is complete. After confirming everything works as expected, you may remove the old `.bak` backup file inside `/data` to reclaim disk space.

### Rollback

If you ever need to roll back to a previous release:

1. Stop the containers without deleting volumes:
   ```bash
   docker compose down
   ```
2. Pin the image tags in `docker-compose.yml` to the previous release version (for example `:0.1.0`).
3. Delete `vigil.duckdb` (and `vigil.duckdb.wal`, if present) inside the data volume. An older Vigil release refuses a DuckDB database migrated by a newer version; DuckDB is rebuilt from the Zova archive.
4. If the Zova format changed, restore `vigil.zova.format-<old>.bak` back to `vigil.zova` inside the data volume. **Note:** Restoring the `.bak` backup discards any files downloaded after the upgrade (they can be re-downloaded from KAP if needed).
5. Start the containers again:
   ```bash
   docker compose up -d
   ```
