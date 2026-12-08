# Le tue mosse brillanti

Sito: https://mosse-brillanti.vercel.app

Scrivi un nickname di Chess.com o Lichess: ogni partita viene analizzata nel browser con Stockfish
e giudicata con gli stessi criteri di [Brilliant Chess](https://wdeloo.github.io/Brilliant-Chess/).
Restano solo le mosse brilliant del giocatore, divise per anno e per mese, con grafici e
l'analisi completa della partita.

- Le partite analizzate restano salvate nel browser (IndexedDB) e non vengono rianalizzate.
- "Esporta analisi" / "Importa analisi" spostano l'archivio su un altro dispositivo.
- Motori: Stockfish 19 (completo e lite, da [stockfish.js](https://github.com/nmrugg/stockfish.js)) e lo Stockfish 17 di Brilliant Chess.

## Sviluppo

```sh
npm install
npm run dev      # http://localhost:4321
npm run build    # sito statico in dist/
```

Ogni push sul ramo `main` viene pubblicato da Vercel.

I criteri di valutazione delle mosse sono un porting di Brilliant Chess di Delo (licenza MIT).
