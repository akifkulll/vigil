# Vigil Kurulum Rehberi / Install Guide

[Türkçe](#türkçe-kurulum-rehberi) · [English](#english-install-guide)

> **Yasal uyarı:** Vigil yatırım tavsiyesi vermez. Burada yer alan bilgiler, şirketlerin Kamuyu Aydınlatma Platformu'nda (KAP) yayımladığı finansal tablolardan hesaplanmıştır ve yatırım danışmanlığı kapsamında değildir. Alım, satım veya elde tutma önerisi, hedef fiyat ya da getiri tahmini içermez. Hesaplamalarda hata olabilir; her bulgu kaynağıyla birlikte gösterilir ve karar vermeden önce asıl bildirimle karşılaştırılmalıdır.

> **Disclaimer:** Vigil does not give investment advice. The information here is calculated from financial statements published by companies on the Public Disclosure Platform (KAP) and is not investment advice. It contains no buy, sell or hold recommendation, price target or return forecast. Calculations may contain errors; every finding is shown with its source and should be checked against the original disclosure.

---

## Türkçe Kurulum Rehberi

Vigil bilgisayarınızda yerel olarak çalışır (Karar 0008). Verileriniz yalnızca kendi bilgisayarınızda saklanır ve dışarıdan erişilemez (yalnızca `127.0.0.1`). Yazılımcı olmanız gerekmez; aşağıdaki adımları sırayla takip etmeniz yeterlidir.

### Gereksinimler

- **İşletim sistemi:** Windows 10/11, macOS veya Linux
- **Disk alanı:** İndirmek istediğiniz her KAP dönemi için ham dosyalar açıldığında yaklaşık **1 GB** yer kaplar (ör. 4 çeyrek için ~4 GB boş alan önerilir)
- **İnternet bağlantısı:** Docker görüntülerini ve seçtiğiniz KAP bildirimlerini indirmek için

---

### 1. Docker Kurulumu

Vigil iki bileşenden (sunucu ve web arayüzü) oluşur ve tek adımda çalışması için **Docker** kullanır.

#### Windows

1. [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) sayfasından kurulum dosyasını indirin ve çalıştırın.
2. Kurulum sırasında **WSL 2** seçeneğini işaretli bırakın; istenirse bilgisayarınızı yeniden başlatın.
3. Kurulum bittikten sonra Başlat menüsünden **Docker Desktop** uygulamasını açın ve sol alt köşede durumun **Engine running** (yeşil) olmasını bekleyin.

#### macOS

1. [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/) sayfasından işlemcinize uygun (Apple Silicon veya Intel) `.dmg` dosyasını indirin.
2. Docker simgesini **Applications (Uygulamalar)** klasörüne sürükleyin ve **Docker** uygulamasını başlatın.
3. Üst menü çubuğundaki balina simgesi sabitlenip Docker Desktop **Engine running** gösterdiğinde hazırsınız.

#### Linux

1. [Docker Engine](https://docs.docker.com/engine/install/) ve **Docker Compose eklentisi** (`docker-compose-plugin`) paketlerini kurun.
2. Servisin çalıştığından emin olun:
   ```bash
   sudo systemctl enable --now docker
   docker compose version
   ```

<!-- Ekran görüntüsü eklenecek: Docker Desktop "Engine running" durumu (docs/images/install-docker-running.png) -->

---

### 2. Vigil Dosyalarını İndirin

1. Vigil'in [GitHub Releases](https://github.com/octacity-org/vigil/releases) sayfasından son sürüm arşivini (veya depo dosyalarını) indirin ve bilgisayarınızda kalıcı bir klasöre (ör. `Belgeler\Vigil` veya `~/Vigil`) çıkarın.
2. Klasörün içinde şu dosyaların bulunduğunu doğrulayın:
   - `docker-compose.yml`
   - `vigil.bat` (Windows başlatıcı)
   - `scripts/start.sh` (macOS ve Linux başlatıcı)

---

### 3. Vigil'i Başlatın

#### Windows

1. Docker Desktop'ın açık olduğundan emin olun.
2. Klasördeki **`vigil.bat`** dosyasına çift tıklayın (veya PowerShell'de `.\vigil.bat` çalıştırın).
3. Başlatıcı ilk açılışta Docker görüntülerini (`ghcr.io/octacity-org/vigil-server` ve `ghcr.io/octacity-org/vigil-web`) indirir, servislerin hazır olmasını bekler ve tarayıcınızda otomatik olarak `http://127.0.0.1:3000` adresini açar.

#### macOS ve Linux

1. Terminali Vigil klasöründe açın.
2. İlk çalıştırmada betiğe çalıştırma izni verin ve başlatın:
   ```bash
   chmod +x scripts/start.sh
   ./scripts/start.sh
   ```
3. Servisler hazır olduğunda tarayıcınızda otomatik olarak `http://127.0.0.1:3000` açılır.

> **Güvenlik notu:** Web arayüzü (`127.0.0.1:3000`) ve API (`127.0.0.1:8787`) yalnızca kendi bilgisayarınızdan erişilebilir; yerel ağa veya internete açılmaz.

---

### 4. İlk Kurulum (Dönem Seçimi ve İndirme)

Yeni bir kurulumda henüz veri bulunmadığı için `http://127.0.0.1:3000` sizi otomatik olarak **İlk kurulum** (`/kurulum`) ekranına yönlendirir:

1. **Dönem seçimi:** İndirmek istediğiniz KAP dönemlerini işaretleyin (örneğin *Son 4 çeyrek* veya *2023/4 – son dönem*).
2. **Disk tahmini:** Seçili dönemler için gereken tahmini disk alanını ve bilgisayarınızdaki boş disk alanını kontrol edin.
3. **İndirmeyi başlatın:** **Seçimi kaydet ve indirmeyi başlat** düğmesine tıklayın.
4. **Canlı ilerleme:** Dönemler KAP sunucusuna nazik olacak şekilde sırayla indirilir. Her dönem için dosya sayısını ve olası hataları canlı olarak görebilirsiniz. Tarayıcı sekmesini kapatıp yeniden açsanız bile indirme arka planda devam eder.
5. **Bulgulara geçin:** İlk dönem tamamlandığında **Bulgulara git** düğmesiyle `/bulgular` sayfasına geçebilirsiniz. Her sayfanın altında yasal uyarı yer alır ve her sayıya tıklayarak kaynak KAP bildirimini görebilirsiniz.

<!-- Ekran görüntüsü eklenecek: İlk kurulum ekranı ve canlı indirme ilerlemesi (docs/images/install-first-run.png) -->
<!-- Ekran görüntüsü eklenecek: Bulgular listesi ve yasal uyarı alt bilgisi (docs/images/install-findings.png) -->

*(İsteğe bağlı)* Daha sonra **Ayarlar** (`/ayarlar`) sayfasından yeni dönem ekleyebilir, eski dönemleri kaldırıp disk alanı açabilir veya bulgu açıklamaları için isteğe bağlı bir LLM sağlayıcısı (Anthropic, Google Gemini, OpenAI uyumlu servis veya yerel Ollama) tanımlayabilirsiniz. LLM ayarı kapalıyken Vigil tüm finansal hesaplamaları ve bulguları tamamen yerel olarak üretir.

---

### 5. Durdurma ve Yeniden Başlatma

Vigil'i durdurmak için Vigil klasöründe şu komutu çalıştırın:

```bash
docker compose down
```

Bu komut yalnızca çalışan konteynerleri durdurur; indirdiğiniz KAP dosyaları ve ayarlarınız `vigil-data` biriminde güvenle saklanır. Yeniden başlatmak için `vigil.bat` veya `./scripts/start.sh` dosyasını çalıştırmanız yeterlidir.

---

### 6. Güncelleme (Verileri Koruyarak)

> **Dikkat:** Güncelleme sırasında **asla** `docker compose down -v` çalıştırmayın; `-v` bayrağı tüm veri birimini siler.

Yeni sürüme verilerinizi koruyarak geçmek için Vigil klasöründe:

```bash
docker compose pull
docker compose up -d
```

Sunucu yeni sürümle açıldığında Zova arşivi veya DuckDB şeması güncelleme gerektiriyorsa geçişi otomatik yapar ve eski Zova dosyasını `.bak` uzantısıyla yedekler. Ayrıntılar ve geri alma adımları için [Güncelleme Rehberi (`docs/upgrade.md`)](upgrade.md) belgesine bakın.

---

### 7. Kaldırma

#### Yalnızca konteynerleri ve görüntüleri kaldırma (verileri saklayarak)

```bash
docker compose down --rmi all
```

#### Tüm verilerle birlikte tamamen kaldırma

İndirdiğiniz tüm KAP dosyalarını, veritabanını ve yerel ayarları da silmek istiyorsanız:

```bash
docker compose down -v --rmi all
```

Ardından Vigil klasörünü silebilirsiniz.

---

### Sorun Giderme

- **Docker çalışmıyor hatası:** Windows veya macOS'ta Docker Desktop uygulamasının açık olduğundan, Linux'ta `sudo systemctl status docker` servisinin çalıştığından emin olun.
- **3000 veya 8787 portu kullanımda:** Bilgisayarınızda başka bir uygulama bu portları kullanıyorsa kapatın veya `docker-compose.yml` içindeki sol taraftaki yerel portu (`127.0.0.1:<yeni-port>:3000`) değiştirin.
- **Hata günlüğünü inceleme:** Sorunu görmek için Vigil klasöründe `docker compose logs -f` komutunu çalıştırabilirsiniz.

---

## English Install Guide

Vigil runs locally on your computer (Decision 0008). Your data stays on your own machine and is bound strictly to `127.0.0.1` so it is never exposed to the network. No developer setup is required.

### Requirements

- **Operating system:** Windows 10/11, macOS, or Linux
- **Disk space:** Unpacked raw KAP filings use roughly **1 GB per quarter** (for example, ~4 GB free space for 4 quarters)
- **Internet connection:** To pull the Docker images and download your chosen KAP quarters

---

### 1. Install Docker

Vigil runs two containers (server and web app) managed by **Docker**.

#### Windows

1. Download and run [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/).
2. Keep the **WSL 2** option enabled during setup and reboot if prompted.
3. Open **Docker Desktop** from the Start menu and wait until the bottom-left status shows **Engine running** (green).

#### macOS

1. Download [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/) matching your processor (Apple Silicon or Intel).
2. Drag Docker into **Applications** and open it.
3. Wait until the whale icon in the menu bar settles and Docker Desktop reports **Engine running**.

#### Linux

1. Install [Docker Engine](https://docs.docker.com/engine/install/) and the **Docker Compose plugin** (`docker-compose-plugin`).
2. Start the daemon and verify Compose:
   ```bash
   sudo systemctl enable --now docker
   docker compose version
   ```

<!-- Screenshot placeholder: Docker Desktop "Engine running" status (docs/images/install-docker-running.png) -->

---

### 2. Download Vigil

1. Download the latest release archive (or repository files) from [GitHub Releases](https://github.com/octacity-org/vigil/releases) and extract it to a folder you will keep (for example `Documents\Vigil` or `~/Vigil`).
2. Confirm the folder contains:
   - `docker-compose.yml`
   - `vigil.bat` (Windows launcher)
   - `scripts/start.sh` (macOS and Linux launcher)

---

### 3. Start Vigil

#### Windows

1. Make sure Docker Desktop is running.
2. Double-click **`vigil.bat`** (or run `.\vigil.bat` in PowerShell).
3. On first start, the launcher pulls the Docker images (`ghcr.io/octacity-org/vigil-server` and `ghcr.io/octacity-org/vigil-web`), waits until Vigil is ready, and opens `http://127.0.0.1:3000` in your browser.

#### macOS and Linux

1. Open a terminal in the Vigil folder.
2. Make the launcher executable once, then start Vigil:
   ```bash
   chmod +x scripts/start.sh
   ./scripts/start.sh
   ```
3. Once both services are ready, your browser opens `http://127.0.0.1:3000` automatically.

> **Local-only access:** Both the web UI (`127.0.0.1:3000`) and the API (`127.0.0.1:8787`) bind to localhost only and cannot be reached from other machines.

---

### 4. First Run (Choose Quarters and Download)

Because a fresh installation has no data yet, `http://127.0.0.1:3000` redirects to the **First run** (`/kurulum`) screen:

1. **Pick quarters:** Check the KAP quarters you want to download (e.g., *Son 4 çeyrek* or *2023/4 – son dönem*).
2. **Check disk space:** Review the estimated disk usage (~1 GB per quarter) alongside your available free space.
3. **Start download:** Click **Seçimi kaydet ve indirmeyi başlat**.
4. **Live progress:** Quarters are downloaded sequentially to stay polite to KAP. File counts and any per-quarter errors update live, and downloads continue on the server even if you close or reload the browser tab.
5. **Open findings:** As soon as a quarter finishes, click **Bulgulara git** to open `/bulgular`. Every page displays the legal disclaimer in the footer, and clicking any number opens its exact KAP source.

<!-- Screenshot placeholder: First-run setup screen and live progress (docs/images/install-first-run.png) -->
<!-- Screenshot placeholder: Findings list with footer disclaimer (docs/images/install-findings.png) -->

*(Optional)* Later, open **Settings** (`/ayarlar`) to add or remove quarters, inspect disk usage per quarter, rebuild DuckDB from the local Zova archive, or configure an optional LLM provider (Anthropic, Google Gemini, any OpenAI-compatible service, or local Ollama). With LLM off (the default), all metrics and findings are computed locally.

---

### 5. Stop and Restart

To stop Vigil while keeping all downloaded data and settings in the `vigil-data` volume:

```bash
docker compose down
```

To start it again later, run `vigil.bat` (Windows) or `./scripts/start.sh` (macOS/Linux).

---

### 6. Update (In-Place Upgrade)

> **Warning:** Never use `docker compose down -v` when updating—the `-v` flag removes the `vigil-data` volume and deletes your archive.

From the Vigil folder, run:

```bash
docker compose pull
docker compose up -d
```

On startup, Vigil automatically migrates your Zova archive (keeping a verified `.bak` backup of the old file, Decision 0009) and DuckDB schema while preserving your settings. See [Upgrade Guide (`docs/upgrade.md`)](upgrade.md) for rollback details.

---

### 7. Remove Vigil

#### Remove containers and images only (keep your data volume)

```bash
docker compose down --rmi all
```

#### Remove everything including downloaded KAP data and settings

```bash
docker compose down -v --rmi all
```

Then delete the Vigil folder from your computer.

---

### Troubleshooting

- **Docker daemon is not running:** Open Docker Desktop (Windows/macOS) or run `sudo systemctl start docker` (Linux).
- **Port 3000 or 8787 already in use:** Stop the conflicting local process, or change the host port on the left side of `docker-compose.yml` (keeping `127.0.0.1:`).
- **Inspecting logs:** Run `docker compose logs -f` in the Vigil folder to view live server and web logs.
