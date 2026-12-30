# Bar practice without real payments

The 2026 venue setup ran long. The presenters had time for one round, and the bar team missed its hands-on practice. Give a member the script below ahead of time. **Recommended** — run it with the shift before event day, then repeat one delivery and one stock correction at the venue before doors. Protect that time even if soundcheck runs late.

## Before anyone orders

The tech prepares an isolated practice setup [as described below](#technical-setup). Label every window **PROVA**. Confirm that the customer and bar see the same synthetic event, with invented products or test stock and no live integrations. Keep real QR codes, terminals, payment details, cash and customer information out of the exercise. Use paper money. If there is any doubt about the destination, use paper slips for the whole drill.

## Guió de 20 minuts per a qui porta l’assaig

Repartiu els papers de client, barra, cuina, repartiment i responsable. Podeu combinar papers. La persona de suport tècnic observa. Comenceu amb el sistema de treball que voldríeu fer servir durant la festa, encara que només tingueu una tauleta.

> Avui treballem amb comandes de prova i diners de paper. Si en qualsevol moment us surt el banc, pareu. Cada cop que agafeu una comanda, digueu el número, on va, què falta i qui la porta. Abans de cobrar, mireu si ja està pagada.

| Minuts | Què fem | Com sabem que ha anat bé |
| --- | --- | --- |
| 0–4 | Demaneu dues aigües per a la taula 3, per pagar en efectiu quan arribin. A «Barra», busqueu la comanda a «Per fer». Llegiu el número, la taula i l’import pendent. | Coincideix amb el que veu el client. Una sola persona prepara les aigües. |
| 4–8 | Quan surti la safata, feu servir «Lliurar» si surt a la fitxa de repartiment, o «Enviar» si ja és al «Prestatge». Feu veure que heu agafat la comanda equivocada. Toqueu «Desfer» de seguida al mateix dispositiu. Comproveu l’estat i repetiu-ho bé. | Ningú l’envia dues vegades. A taula, comproveu el número, simuleu el cobrament i torneu el canvi. A «Cercar», contrasteu el que hi consta amb el que ha passat. |
| 8–12 | Demaneu una beguda i un bikini. La beguda està a punt abans. Si només enllestiu una part, marqueu només aquelles línies. Digueu qui espera el bikini i qui cobrarà. Feu també una «Recollida» pel número. | «Llest» indica preparació. El que falta continua visible. No cobreu dues vegades ni doneu per lliurada tota la comanda quan encara falta menjar. |
| 12–16 | A «Estoc», apunteu quantes unitats queden d’un producte que ja es compta. Poseu-lo a zero. El client comprova la variant esgotada. Torneu-hi a posar la quantitat inicial i comproveu que es pot tornar a demanar. | Ho fa un membre amb el seu accés habitual. Sap a qui ha d’avisar si cal canviar un producte o si li falta permís. |
| 16–20 | Canvieu de persona a la tauleta sense aturar la feina. Feu entrar dues comandes a la mateixa taula i una de recollida. La persona que explicava l’aplicació calla. | El relleu sap què falta, qui ha sortit i què queda per cobrar. Si cal tenir algú fix a la tauleta, anoteu quina decisió o informació ho fa necessari. |

**Compte amb el cobrament.** En un repartiment sense canvis, al cap de dos minuts el sistema pot donar per cobrat l’import previst. Si el client no hi era o no ha pagat, aviseu el responsable amb el número de comanda. No deduïu que els diners han arribat només perquè ho digui la pantalla.

**Abans d’obrir**, feu que una altra persona expliqui i repeteixi els passos sense ajuda. Anoteu on s’ha encallat. Aneu fins a l’última taula i acordeu un punt clar per a les de fora. Tanqueu la prova i retireu els cartells de prova. Confirmeu l’esdeveniment i l’estoc reals amb el responsable.

## Technical setup

**Recommended for a shared practice order today** — use a single development laptop with separate browser profiles pointed at the same local API. The [2026 integration rehearsal](rehearsal.md) used real payments and refunds. A staging label, a copied event or Quina's «Mode proves» alone cannot guarantee a charge-free exercise.

1. Follow [Getting started](../../README.md#getting-started) in a fresh checkout. Use fresh local random values for the three required secrets. Set other integrations to `disabled`, including payment providers, push and exports. Check for environment overrides and use a free local port 8787. The seed can reuse a running server.
2. Run `npm run build -w @comandes/customer`, then `npm run seed:local -w @comandes/api`. Start `npm run dev -w @comandes/api` and, in another terminal, `npm run dev -w @comandes/member -- --localhost`. Press `w` for the member web app. Keep the development services on loopback.
3. Open [the local customer event](http://localhost:8787/quina-prova). Use «Entrada de prova» from the member web app with a fictional local organization member as in the [event tests](../../apps/api/test/event-fixtures.ts). Check access to the same event and station. An arbitrary external address can sign in locally without having event access. Use separate profiles for a second member. Keep both apps' standalone mocks off.
4. Send the first water order. Match its number, table and total on both sides. Use only simulated cash at handover. Check «Desfer» promptly and [what dispatch can record](../../apps/api/src/features/orders/dispatch.ts). For the stock exercise, try the Nestea variant under Refresc. [Membership allows correcting an existing count in an open event](../../packages/domain/src/permissions.ts). Check the installed version, station access and who can change the menu or start counting a new product.
5. Close the practice profiles and stop both servers. Keep practice data out of reports, stock and cash reconciliation. For multiple physical tablets use a separately verified, isolated training environment with restricted access. Never expose the local development login to the venue network. If that environment is unavailable, do the shared order on the laptop and walk the route with paper.

For an individual introduction, [the standalone mock modes](../../README.md#without-the-api-the-fake-modes) are useful. The customer mock simulates its own bar. The member fake has separate data. An order placed in one will never reach the other.
