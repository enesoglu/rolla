/**
 * Aynı anda tek iş kilidi. Çift dokunuş, Enter'ın tuş tekrarı ya da Gönder+Pas
 * art arda geldiğinde ikinci istek hiç başlamasın diye.
 *
 * Kilit SENKRON: `run` çağrıldığı anda `busy` olur. React state'ine güvenilemez
 * çünkü iki olay yeniden render arasına sığabilir; state yalnızca arayüzü
 * (aria-disabled) yansıtmak için `onBusyChange` ile besleniyor.
 */
export type SingleFlight = {
  readonly busy: boolean;
  /**
   * Başka bir iş sürüyorsa `task`ı HİÇ çağırmadan hemen döner. Aksi hâlde
   * çalıştırır; başarıyla da hatayla da bitse kilidi bırakır (hata yukarı
   * fırlatılır, yutulmaz) — yoksa tek başarısız istek oyunu kilitler.
   */
  run(task: () => Promise<void>): Promise<void>;
};

export function createSingleFlight(onBusyChange?: (busy: boolean) => void): SingleFlight {
  let busy = false;

  return {
    get busy() {
      return busy;
    },
    async run(task) {
      // async fonksiyon ilk await'e kadar senkron çalışır: kontrol ve kilit
      // arasına başka hiçbir olay giremez.
      if (busy) return;
      busy = true;
      onBusyChange?.(true);
      try {
        await task();
      } finally {
        busy = false;
        onBusyChange?.(false);
      }
    },
  };
}
