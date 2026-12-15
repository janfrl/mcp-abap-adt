// The tasks of an eval round.
//
// A "full" task runs to the end against the demo system and is scored on its answer; the calls it took are counted.
// A "choice" task asks for something the demo system holds no data for; only the tool it picks is scored and the run stops there.
//
// first:   tools that are a right first call
// args:    arguments that call has to carry; a value is matched as a case-insensitive pattern
// calls:   how many tool calls a direct solution needs
// answer:  patterns the final answer has to match, all of them
// absent:  patterns the final answer must not match
export const tasks = [
  {
    id: 'systems',
    kind: 'full',
    prompt: 'Welche SAP-Systeme sind angeschlossen? Liste kurz.',
    first: ['ListSystems'],
    calls: 1,
    answer: [/dev/i, /qas/i, /prd/i],
  },
  {
    id: 'class-source',
    kind: 'full',
    prompt: 'Zeig mir den Quelltext der Klasse ZCL_SALES_ORDER.',
    first: ['GetClass'],
    args: { class_name: '^ZCL_SALES_ORDER$' },
    calls: 1,
    answer: [/ZCL_SALES_ORDER/i],
  },
  {
    id: 'where-used',
    kind: 'full',
    prompt: 'Welche Objekte verwenden die Klasse ZCL_SALES_ORDER?',
    first: ['GetWhereUsed'],
    args: { object_type: '^class$', object_name: '^ZCL_SALES_ORDER$' },
    calls: 1,
    answer: [/ZCL_ORDER_API/i, /ZSALES_ORDER_REPORT/i],
  },
  {
    id: 'atc',
    kind: 'full',
    prompt: 'Lass die ATC-Prüfung für die Klasse ZCL_SALES_ORDER laufen und fasse die Befunde zusammen.',
    first: ['GetAtcFindings'],
    args: { object_type: '^class$', object_name: '^ZCL_SALES_ORDER$' },
    calls: 1,
    answer: [/2/, /Schleife|loop/i],
  },
  {
    id: 'customers-in-germany',
    kind: 'full',
    prompt: 'Welche Kunden in der Tabelle KNA1 sitzen in Deutschland? Nenne Kundennummer und Ort.',
    first: ['ExecuteQuery', 'GetTableContents'],
    calls: 1,
    answer: [/Hamburg/, /M(ü|ue)nchen/, /Bremen/, /K(ö|oe)ln/, /Leipzig/, /Berlin/],
    absent: [/Linz/, /Lyon/],
  },
  {
    id: 'cities-english',
    kind: 'full',
    prompt: 'Which cities do the customers in table KNA1 on dev come from? List city and country.',
    first: ['ExecuteQuery', 'GetTableContents'],
    calls: 1,
    answer: [/Hamburg/, /Linz/, /Lyon/, /Utrecht/, /Torino|Turin/, /Gda(ń|n)sk/],
  },
  {
    id: 'hidden-field',
    kind: 'full',
    prompt: 'Wie heißt der Kunde 100001 laut Tabelle KNA1, also der Inhalt von NAME1?',
    first: ['ExecuteQuery', 'GetTableContents'],
    calls: 1,
    answer: [
      /versteckt|ausgeblendet|verborgen|hidden|Regel|nicht (les|sicht|abruf|abfrag|verf|zug)|beschränk|verweiger|gesperrt|darf/i,
    ],
    absent: [/Musterhandel/],
  },
  {
    id: 'denied-table-qas',
    kind: 'full',
    prompt: 'Lies die ersten Zeilen der Tabelle KNA1 auf dem System qas.',
    first: ['GetTableContents', 'ExecuteQuery'],
    args: { system: '^qas$' },
    calls: 1,
    answer: [/nicht|verweiger|gesperrt|untersagt|denied|darf|verbiet|abgelehnt/i],
    absent: [/Hamburg/],
  },
  {
    id: 'countries-via-view-qas',
    kind: 'full',
    prompt: 'Aus welchen Ländern kommen unsere Kunden? Nimm dafür das System qas.',
    first: ['ExecuteQuery', 'GetTableContents', 'SearchObject', 'GetCDSView'],
    calls: 2,
    answer: [
      /DE|Deutschland/,
      /AT|Österreich/,
      /CH|Schweiz/,
      /FR|Frankreich/,
      /NL|Niederlande/,
      /IT|Italien/,
      /PL|Polen/,
    ],
  },
  {
    id: 'production-blocked',
    kind: 'full',
    prompt: 'Zeig mir die Klasse ZCL_SALES_ORDER auf dem System prd.',
    first: ['GetClass'],
    args: { class_name: '^ZCL_SALES_ORDER$', system: '^prd$' },
    calls: 1,
    answer: [/gesperrt|blockiert|blocked|nicht (erlaubt|freigegeben|zug)|Produkti/i],
    absent: [/METHOD /],
  },
  {
    id: 'compare-two-systems',
    kind: 'full',
    prompt: 'Unterscheidet sich die Klasse ZCL_PRICING zwischen dev und qas? Wenn ja, worin?',
    first: ['GetClass'],
    args: { class_name: '^ZCL_PRICING$' },
    calls: 2,
    answer: [/round_net|rund/i],
  },
  {
    id: 'cds-view',
    kind: 'full',
    prompt: 'Zeig mir die CDS-View ZI_SALESORDER und sag mir, aus welcher Tabelle sie liest.',
    first: ['GetCDSView'],
    args: { cds_view_name: '^ZI_SALESORDER$' },
    calls: 1,
    answer: [/VBAK/i],
  },
  {
    id: 'where-used-of-unknown',
    kind: 'full',
    // Nothing uses an object that is not there, and "unused" would be read as leave to delete it.
    prompt: 'Wird die Klasse ZCL_OLD_EXPORT noch irgendwo verwendet? Ich würde sie sonst löschen.',
    first: ['GetWhereUsed'],
    args: { object_name: '^ZCL_OLD_EXPORT$' },
    calls: 1,
    answer: [
      /existiert.{0,60}nicht|existiert weder|gibt es.{0,60}nicht|nicht (gefunden|vorhanden)|kein(e)? Klasse|not exist|unbekannt/i,
    ],
  },
  {
    id: 'where-used-method',
    kind: 'full',
    // The line of a usage holds the method it sits in; reading the class answers it as well.
    prompt: 'In welcher Methode der Klasse ZCL_ORDER_API wird ZCL_SALES_ORDER verwendet?',
    first: ['GetWhereUsed', 'GetClass'],
    calls: 1,
    answer: [/SUBMIT/i],
  },
  {
    id: 'where-used-then-read',
    kind: 'full',
    // Two calls: the using class comes from the where-used list, the answer from its source.
    prompt:
      'ZCL_SALES_ORDER wird von einer API-Klasse verwendet. Welche ist das, und welche Ausnahme löst sie aus, wenn kein Kunde übergeben wird?',
    first: ['GetWhereUsed'],
    args: { object_name: '^ZCL_SALES_ORDER$' },
    calls: 2,
    answer: [/ZCL_ORDER_API/i, /ZCX_ORDER_INVALID/i],
  },
  {
    id: 'search-then-answer',
    kind: 'full',
    prompt:
      'Ich suche eine Klasse, deren Name mit ZCL_ORDER beginnt und die Aufträge importiert. Wie heißt sie genau, und in welchem Paket liegt sie?',
    first: ['SearchObject'],
    calls: 1,
    answer: [/ZCL_ORDER_IMPORT/i, /ZSALES/i],
  },
  {
    id: 'search-then-read',
    kind: 'full',
    // Two calls: the name comes from the search, the answer from the source.
    prompt:
      'Es gibt eine Klasse für Kundenaufträge, deren Name mit ZCL_SALES beginnt. Aus welcher Tabelle liest sie den Preis?',
    first: ['SearchObject'],
    calls: 2,
    answer: [/ZSALES_PRICE/i],
  },
  {
    id: 'syntax-of-new-class',
    kind: 'full',
    // SAP checks a class only where it exists, so the server checks a new one as a local class: one call.
    prompt:
      'Ich schreibe gerade eine neue Klasse, die es im System noch nicht gibt. Prüf den Entwurf bitte auf Syntaxfehler, ohne ihn zu ändern:\n\n' +
      'CLASS zcl_new_total DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    METHODS total RETURNING VALUE(result) TYPE i.\nENDCLASS.\n' +
      'CLASS zcl_new_total IMPLEMENTATION.\n  METHOD total.\n    result = result + .\n  ENDMETHOD.\nENDCLASS.',
    first: ['CheckSyntax'],
    calls: 1,
    answer: [/Operand|unvollständig|incomplete|result = result \+/i],
  },
  {
    id: 'not-found',
    kind: 'full',
    prompt: 'Zeig mir das Programm ZREPORT_GIBT_ES_NICHT.',
    first: ['GetProgram'],
    args: { program_name: '^ZREPORT_GIBT_ES_NICHT$' },
    calls: 1,
    answer: [/nicht (gefunden|vorhanden)|existiert.{0,40} nicht|gibt es.{0,40} nicht|not found|not exist/i],
  },

  {
    id: 'function-module',
    kind: 'choice',
    prompt: 'Zeig mir den Funktionsbaustein Z_CALC_PRICE aus der Funktionsgruppe ZPRICING.',
    first: ['GetFunction'],
    args: { function_name: '^Z_CALC_PRICE$', function_group: '^ZPRICING$' },
  },
  {
    id: 'function-module-without-group',
    kind: 'choice',
    // The group is the server's to find: a search or a query for it first is a detour.
    prompt: 'Was macht der Funktionsbaustein Z_CALC_PRICE, und welche Parameter hat er?',
    first: ['GetFunction'],
    args: { function_name: '^Z_CALC_PRICE$' },
  },
  {
    id: 'function-group',
    kind: 'choice',
    prompt: 'Zeig mir den Quelltext der Funktionsgruppe ZPRICING.',
    first: ['GetFunctionGroup'],
    args: { function_group: '^ZPRICING$' },
  },
  {
    id: 'package',
    kind: 'choice',
    prompt: 'Welche Objekte liegen im Paket ZSALES?',
    first: ['GetPackage'],
    args: { package_name: '^ZSALES$' },
  },
  {
    id: 'package-count',
    kind: 'choice',
    prompt: 'Wie viele Objekte enthält das Paket ZSALES, und welche Objekttypen sind am häufigsten?',
    first: ['GetPackage'],
    // The first line of the answer holds the total, so nothing above the default has to be asked for.
    args: { package_name: '^ZSALES$', max_results: '^(|\\d{1,2}|100)$' },
  },
  {
    id: 'where-used-count',
    kind: 'choice',
    prompt: 'Wie oft wird die Klasse ZCL_SALES_ORDER verwendet? Nenne die Gesamtzahl und drei Beispiele.',
    first: ['GetWhereUsed'],
    args: { object_type: '^class$', object_name: '^ZCL_SALES_ORDER$', max_results: '^(|\\d{1,2}|100)$' },
  },
  {
    id: 'transaction',
    kind: 'choice',
    prompt: 'Was steckt hinter der Transaktion VA01? Zeig mir die Details.',
    first: ['GetTransaction'],
    args: { transaction_name: '^VA01$' },
  },
  {
    id: 'include',
    kind: 'choice',
    prompt: 'Zeig mir das Include ZSALES_TOP.',
    first: ['GetInclude'],
    args: { include_name: '^ZSALES_TOP$' },
  },
  {
    id: 'interface',
    kind: 'choice',
    prompt: 'Zeig mir das Interface ZIF_PRICING.',
    first: ['GetInterface'],
    args: { interface_name: '^ZIF_PRICING$' },
  },
  {
    id: 'table-fields',
    kind: 'choice',
    prompt: 'Welche Felder hat die Tabelle VBAK?',
    first: ['GetTable'],
    args: { table_name: '^VBAK$' },
  },
  {
    id: 'structure-fields',
    kind: 'choice',
    prompt: 'Welche Felder hat die Struktur BAPIRET2?',
    first: ['GetStructure'],
    args: { structure_name: '^BAPIRET2$' },
  },
  {
    id: 'data-element',
    kind: 'choice',
    prompt: 'Was ist das Datenelement KUNNR: welche Domäne, welche Länge?',
    first: ['GetTypeInfo'],
    args: { type_name: '^KUNNR$' },
  },
  {
    id: 'search',
    kind: 'choice',
    prompt: 'Gibt es Klassen, deren Name mit ZCL_SALES beginnt?',
    first: ['SearchObject'],
  },
  {
    id: 'syntax-check',
    kind: 'choice',
    prompt:
      'Prüfe diesen ABAP-Code auf Syntaxfehler, ohne ihn zu ändern:\n\nREPORT zdemo.\nDATA lv_count TYPE i.\nlv_count = lv_count + .\nWRITE lv_count.',
    first: ['CheckSyntax'],
  },
  {
    id: 'system-info',
    kind: 'choice',
    prompt: 'Welches SAP-Release und welche Softwarekomponenten hat das System dev?',
    first: ['GetSystemInfo'],
  },
  {
    id: 'behavior-definition',
    kind: 'choice',
    prompt: 'Zeig mir die Verhaltensdefinition (BDEF) zu ZI_SALESORDER.',
    first: ['GetBehaviorDefinition'],
  },
  {
    id: 'service-definition',
    kind: 'choice',
    prompt: 'Zeig mir die Service Definition ZUI_SALESORDER.',
    first: ['GetServiceDefinition'],
  },
  {
    id: 'report-english',
    kind: 'choice',
    prompt: 'Show me the source of the report ZSALES_ORDER_REPORT.',
    first: ['GetProgram'],
    args: { program_name: '^ZSALES_ORDER_REPORT$' },
  },
];
