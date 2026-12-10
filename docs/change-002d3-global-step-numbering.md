# CHANGE-002D3 – Löpande PDF-stegnumrering

Bas a6a17d4d816040f79a71a3d11340552fcde21aa7, mergad PR #58 och grön main CI 48476787127. Ägarbeslut efter D2 REV2, före E. Endast PDF-presentation.

## Beslut
- Ett löpnummer per presenterat event: befintligt index i `shown`/`planned` + 1, ingen ny sortering eller numrering av originalets Event.number. Samma nummer för alla chunks av ett event; (1/2), (2/2) etc. endast när n>1. Numret är stort (30 pt kompakt, 32 pt helsida), ensamt, fetstil, uppe till vänster. Ingen Steg- eller Huvudmodell-rubrik.
- Delmodellens befintliga stabila ID (Delmodell N) diskret högerställt i 10 pt; på egen rad under oförändrat 25 pt totalt byggantal när flera exemplar, annars på rubrikens baslinje. Delkvantiteter fortsatt per exemplar. Delmodellreferenser i monteringsetiketter oförändrade. Inga nya instanser eller ändrade grupp-ID.
- Omslagets stegantal = len(shown) (unika presenterade events, inte paneler/chunks, inte expanderade events). Borg 31 i stället för 47; small 8 i stället för 10. Sidplan, bildstorlek/placering, ram, etiketter och dellista oförändrade. Ingen ny dependency, renderingsanrop, API/CLI/manifest/CSV-ändring eller input-meta. Intern numrering kvar, även worker step-index. Ingen release/deploy/Modal.

## Acceptans
Faktiska Linux/CI PDF-regressioner: oberoende orakel verifierar exakta globala rubriker och grupp/byggantal, ingen Steg N/Huvudmodell, inga överflödiga fortsättningar. Borg 1..31 i ordning över 24 sidor, 47 expanderade events/100 fysiska delar; small 1,2(1/2),2(2/2),3,4,5,6,7,8 över 9 sidor och 10 originalevents/14 delar. Basic 1..5 och repeated 1..6 (5/6 sidor); single-copy grupper också kontrolleras. Befintliga eventordning, lokala delkvantiteter, monteringsreferenser, fysisk BOM, 31 inbäddade borgmodellbilder, markering/ROTSTEP, warm byte-identitet, budgetar och säkerhetsgrindar kvar. Jämför verkliga PDF-artefakter med D2 REV2, samtliga 184 bildplaceringar och 67 ramar förväntat oförändrade; kontrollera visuell läsbarhet, sifferstorlek och delmodellreferens utan kollision, inklusive övre/nedre panel, fortsättningar, omslag och monteringssteg. Ingen ny tillfällig preview-artefakt i ordinarie CI.

Status IMPLEMENTED_PENDING_CI_AND_PDF_REVIEW. E separat efter godkänd D3 och merge; tidigare livegrindar kvar.
