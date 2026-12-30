# Katvero · Community 1.0.1 preview

[AGPL-3.0-only](LICENSE) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY.md) · [Türkçe kurulum](#türkçe-kurulum)

Katvero brings monitoring, inventory and AI-assisted incident review into Grafana. This source snapshot targets a fresh Docker Compose lab only. It contains no customer database, signed distribution or Kubernetes release. An external AI provider is not provisioned automatically.

![Katvero Agent Office with synthetic data](office.jpg)

The Agent Office screenshot uses synthetic data. See the [service architecture and review guide](GRAFANA.md). A new installation starts with an empty inventory.

## Isolated build

Use a disposable host with Docker Compose v2, Python 3.12, Git, Go 1.27.5, unzip, Node.js 24.5+ and npm 11. Use a network without access to production. OpenBao requires GitHub access. Package and image downloads require registry access or populated caches. The host builds the native Linux architecture. Set BAO_ARCH to arm64 or amd64 for cross compilation. Avoid existing volumes and check network overlap in compose.yaml first.

```sh
sh test.sh
sh prepare.sh
docker compose build
docker compose up -d
docker compose ps -a
```

Open http://127.0.0.1:18976/ locally and create a synthetic administrator and customer. Keep real targets and credentials out of this preview. Stop with `docker compose down` to retain volumes. The service named `vault` runs OpenBao for internal API compatibility.

## Türkçe kurulum

Katvero, Grafana üzerinde envanter, izleme ve yapay zekâ destekli vaka incelemeyi birleştirir. Bu açık kaynak önizlemesi laboratuvar kullanımı içindir. Yukarıdaki komutları boş ve üretimden yalıtılmış bir makinede sırayla çalıştırın. İlk komut yapılandırmayı ve birim testlerini kontrol eder. İkincisi eklentiyi kaynaktan derler. Sonraki komutlar imajları oluşturur, servisleri başlatır ve durumlarını listeler. Yerel adresten örnek yönetici ve müşteri oluşturun. Mevcut Vault verisini bağlamayın. Kurulum dış sistemlere erişim gerektiren entegrasyonları kendiliğinden doğrulamaz.

[Geçiş kararı ve test kapsamı](REVIEW.md) · [Bileşenler](THIRD_PARTY.md)

The login page offers the reviewed Katvero source archive at /source.zip. Only files pinned in source-index.json are included. A mismatch stops preparation. Never add local configuration or secrets to the index. For the derived OpenBao build see build-bao.sh. This source preview contains no third-party service binaries.
