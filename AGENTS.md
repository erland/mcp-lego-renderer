# Projektinstruktion
Läs `.system-builder/work-status.yaml`, aktuell plan, funktionsspecifikation, arkitektur och relevanta ADR innan ändring. Ett DEV-steg per körning. Validera verkligt resultat och uppdatera status först efter PASS. Ändra inte LEGO Modellbyggaren inom detta repo.
Ingen LLM, modellgenerering, byggordningsgenerering eller godtycklig kodexekvering i MCP.
MPD är gränssnittet; ändra aldrig den mottagna originalfilen.
Ingen extern livekörning med kostnad som del av utvecklings-/releasetest utan uttryckligt godkännande. I tjänstens ordinarie renderingsflöde krävs ingen separat kostnadsbekräftelse (CHANGE-005).
Återanvänd inte hemligheter, användardata eller databaser från Blender Workspace. Kontrollera återanvändningsrätt och dokumentera källhash samt filproveniens vid faktisk kodöverföring.
