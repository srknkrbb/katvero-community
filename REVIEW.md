# Katvero Community 1.0.2

Katvero özgün kaynak kodu [GNU AGPL sürüm 3](LICENSE) altında yayımlanmıştır. SPDX tanımı `AGPL-3.0-only`. Üçüncü taraf bileşenlerin lisansları [ayrı listelenmiştir](THIRD_PARTY.md).

Giriş sayfasında incelenen sürümün kaynak dosyalarına ücretsiz erişim sunulur. Değişikliklerde dosya listesini yeniden inceleyin ve duyuruları güncelleyin. Başka ikililer dağıtılacaksa eşleşen kaynakları, kurulum betiklerini ve gerekli lisans metinlerini de sağlayın. [AGPL bölümler 5, 6 ve 13](https://www.gnu.org/licenses/agpl-3.0.html)

ARM64 laboratuvarında yeni OpenBao derlemesi ile TLS, Raft, tek kullanımlık AppRole erişimi, KV v2, hatalı CAS ve yetkisiz erişim reddi, SQLite gizliliği, yeniden başlatma ve veri bütünlüğü doğrulandı. Mevcut Vault verisini bu imaja bağlamayın. Yerinde geçiş, çoklu düğüm ve Transit test edilmedi. [OpenBao geçiş kapsamı](https://openbao.org/docs/guides/migration/)

AMD64 laboratuvarı Apple Silicon üzerinde emülasyonla çalıştırıldı. İlk kurulum, örnek müşteri, Katvero API, OpenBao, SQLite, VictoriaMetrics ve Loki kontrolleri geçti. Grafana katalog onayı alınmadı.

Önceki AMD64 ve ARM64 taramaları 1.0.0 sürümüne aittir. 1.0.2 sürümünde Grafana eklentisi ve Katvero API ayrı süreçlerde çalışır. Yeni bir laboratuvar kurun. Önceki sürümün kalıcı disklerini doğrudan bağlamayın.
