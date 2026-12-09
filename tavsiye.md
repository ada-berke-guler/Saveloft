# Geliştirme fikirleri

Henüz hiçbiri yapılmadı. Öncelik önerisi: **1, 4 ve 10**.

## Hızlı ve faydalı

1. **Yorumları da indir.** Yazı postlarında yorumlar `post.md`'nin sonuna (ya da ayrı bir `comments.md` dosyasına) yazılsın. Detay penceresinde zaten çekilen yorum verisi (`src/reddit/comments.ts`) diske yazılabilir.
2. **İndirilenleri klasörde göster.** Detay penceresine "Klasörü aç" butonu (`chrome.downloads.show`). Şu an sadece yol yazıyor.
3. **Okundu / okunmadı işareti.** Açılan postlar soluk görünsün; "sadece okunmamışlar" filtresi.

## Düzenleme

4. **Etiketler / koleksiyonlar.** Postlara kendi etiketlerini ekle ("tarif", "sonra oku", "iş"), etikete göre filtrele ve toplu indir. İsteğe bağlı olarak etiket adı indirme klasörü olarak kullanılabilir.
5. **Notlar.** Her posta kısa kişisel not; aramada da çıksın.
6. **Ölü link taraması.** Silinmiş/kaldırılmış postları tek tuşla bul ve işaretle; kaybolmadan önce indirmen için uyar.

## Arama

7. **Tam metin arama.** Sadece başlıkta değil, post metninde ve (indirilmişse) yorumlarda da ara.
8. **İstatistik paneli.** En çok kaydedilen subredditler, aylara göre kaydetme sayısı, toplam indirilen boyut.

## Otomasyon

9. **Otomatik senkronizasyon.** Belirli aralıklarla (`chrome.alarms`) yeni kaydedilenleri çek ve "Media only" gibi ayarlara göre otomatik indir.
10. **Kaydet → indir → unsave akışı.** Başarıyla indirilenleri isteğe bağlı olarak Reddit'ten unsave et; Reddit'in 1000 kayıt sınırına takılmamak için.
