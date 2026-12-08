// Every SPARQL query the page sends. The endpoint predefines wd:, wdt:, p:, ps:, pq:, pr:, psv:, prov:,
// wikibase:, rdfs:, schema: and skos: for base.semlab.io.
//
// Property and class ids used here:
//   Q18806 Linking Lost Jazz "Shrine"      P1 instance of          P21 associated entities (block tags)
//   P24 parent document   P26 reference block   P200 file URL (image)   P3 thumbnail URL   P8 Wikidata QID
//   P98 date   P120 start time   P121 end time   P117 subject has role   P262 object has role
//   P152 street address   P175 preceded by   P176 succeeded by   P125 location
//   P103 published in   P13 transcript interviewee   P249 full work available at URL

const STATEMENT = "http://base.semlab.io/prop/statement/P";
const CLAIM = "http://base.semlab.io/prop/P";
const QUALIFIER = "http://base.semlab.io/prop/qualifier/P";
const DIRECT = "http://base.semlab.io/prop/direct/";

// One building (a list of ids), or every shrine at once when ids is null: the build step asks once for all.
const values = (ids) => (ids ? `VALUES ?shrine { ${ids.map((q) => "wd:" + q).join(" ")} }` : "?shrine wdt:P1 wd:Q18806 .");

// Statements that point at the shrine (block tags and "main subject" are left out) and statements on the shrine.
const statements = (ids) => `${values(ids)}
  { ?st ?ps ?shrine . FILTER(STRSTARTS(STR(?ps), "${STATEMENT}") && ?ps != ps:P21 && ?ps != ps:P77 && ?ps != ps:P251) }
  UNION { ?shrine ?claim ?st . FILTER(STRSTARTS(STR(?claim), "${CLAIM}")) }`;

export const Q = {
  // ----- the row of buildings -----
  shrines: () => `SELECT ?s ?label ?desc ?addr ?start ?end WHERE {
  ?s wdt:P1 wd:Q18806 ; rdfs:label ?label . FILTER(LANG(?label) = "en")
  OPTIONAL { ?s schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?s wdt:P152 ?addr }
  OPTIONAL { ?s wdt:P120 ?start }
  OPTIONAL { ?s wdt:P121 ?end } }`,

  aliases: () => `SELECT ?s ?alt WHERE { ?s wdt:P1 wd:Q18806 ; skos:altLabel ?alt . FILTER(LANG(?alt) = "en") }`,

  // ?a was later ?b: the same building under another name.
  succession: () => `SELECT ?a ?b WHERE { ?a wdt:P1 wd:Q18806 . ?b wdt:P1 wd:Q18806 . { ?a wdt:P176 ?b } UNION { ?b wdt:P175 ?a } }`,

  // How much is recorded about each shrine, and how much of it carries a date. Orders the row.
  counts: () => `SELECT ?s (COUNT(DISTINCT ?st) AS ?stmts) (COUNT(DISTINCT ?dst) AS ?dated) WHERE {
  ?s wdt:P1 wd:Q18806 . ?st ?ps ?s .
  FILTER(STRSTARTS(STR(?ps), "${STATEMENT}") && ?ps != ps:P21 && ?ps != ps:P77)
  OPTIONAL { VALUES ?dq { pq:P98 pq:P120 pq:P121 } ?st ?dq ?dt . BIND(?st AS ?dst) } } GROUP BY ?s`,

  adCounts: () => `SELECT ?s (COUNT(DISTINCT ?b) AS ?ads) WHERE { ?s wdt:P1 wd:Q18806 . ?b wdt:P21 ?s ; wdt:P200 ?img } GROUP BY ?s`,

  // ----- one building -----
  incoming: (ids) => `SELECT ?st ?s ?ps ?shrine WHERE { ${values(ids)}
  ?st ?ps ?shrine . FILTER(STRSTARTS(STR(?ps), "${STATEMENT}") && ?ps != ps:P21 && ?ps != ps:P77 && ?ps != ps:P251)
  ?s ?claim ?st . FILTER(STRSTARTS(STR(?claim), "${CLAIM}")) }`,

  outgoing: (ids) => `SELECT ?st ?ps ?o ?prec ?shrine WHERE { ${values(ids)}
  ?shrine ?claim ?st . FILTER(STRSTARTS(STR(?claim), "${CLAIM}"))
  ?st ?ps ?o . FILTER(STRSTARTS(STR(?ps), "${STATEMENT}"))
  OPTIONAL { ?st ?psv ?node . ?node wikibase:timeValue ?o ; wikibase:timePrecision ?prec } }`,

  // Dates (with their precision) and roles on those statements.
  quals: (ids) => `SELECT ?shrine ?st ?pq ?v ?prec ?vl WHERE { ${statements(ids)}
  ?st ?pq ?v . FILTER(STRSTARTS(STR(?pq), "${QUALIFIER}"))
  OPTIONAL { ?st ?pqv ?node . ?node wikibase:timeValue ?v ; wikibase:timePrecision ?prec }
  OPTIONAL { ?v rdfs:label ?vl . FILTER(LANG(?vl) = "en") } }`,

  // The block of text each statement cites, its document, and the block's image when it is an advertisement.
  refs: (ids) => `SELECT ?shrine ?st ?block ?doc ?img WHERE { ${statements(ids)}
  ?st prov:wasDerivedFrom ?ref . ?ref pr:P26 ?block . ?block wdt:P24 ?doc .
  OPTIONAL { ?block wdt:P200 ?img } }`,

  // Everything linked to the shrine in either direction: name, description, class, portrait, Wikidata id.
  entities: (ids) => `SELECT ?shrine ?e ?label ?desc ?thumb ?wd ?img ?cl WHERE { ${values(ids)}
  { ?e ?p ?shrine } UNION { ?shrine ?p ?e }
  FILTER(STRSTARTS(STR(?p), "${DIRECT}") && ?p != wdt:P21 && ?p != wdt:P77)
  ?e rdfs:label ?label . FILTER(LANG(?label) = "en")
  OPTIONAL { ?e schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?e wdt:P3 ?thumb }
  OPTIONAL { ?e wdt:P8 ?wd }
  OPTIONAL { ?e wdt:P200 ?img }
  OPTIONAL { ?e wdt:P1 ?c . ?c rdfs:label ?cl . FILTER(LANG(?cl) = "en") } }`,

  // Events held at the shrine: who performed, organized or sponsored, and the event's own dates.
  events: (ids) => `SELECT ?shrine ?ev ?p ?x ?date ?prec WHERE { ${values(ids)}
  ?ev wdt:P125 ?shrine .
  { VALUES ?p { wdt:P68 wdt:P93 wdt:P196 wdt:P252 wdt:P178 } ?x ?p ?ev }
  UNION { VALUES ?p { wdt:P198 wdt:P75 wdt:P126 wdt:P74 wdt:P155 wdt:P96 } ?ev ?p ?x }
  UNION { VALUES (?claim ?value ?p) { (p:P98 psv:P98 wdt:P98) (p:P120 psv:P120 wdt:P120) (p:P121 psv:P121 wdt:P121) }
          ?ev ?claim ?s2 . ?s2 ?value ?node . ?node wikibase:timeValue ?date ; wikibase:timePrecision ?prec } }`,

  eventEntities: (ids) => `SELECT ?shrine ?e ?label ?desc ?thumb ?wd ?cl WHERE { ${values(ids)}
  ?ev wdt:P125 ?shrine .
  { VALUES ?p { wdt:P68 wdt:P93 wdt:P196 wdt:P252 wdt:P178 } ?e ?p ?ev }
  UNION { VALUES ?p { wdt:P198 wdt:P75 wdt:P126 wdt:P74 wdt:P155 wdt:P96 } ?ev ?p ?e }
  ?e rdfs:label ?label . FILTER(LANG(?label) = "en")
  OPTIONAL { ?e schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?e wdt:P3 ?thumb }
  OPTIONAL { ?e wdt:P8 ?wd }
  OPTIONAL { ?e wdt:P1 ?c . ?c rdfs:label ?cl . FILTER(LANG(?cl) = "en") } }`,

  // Advertisements: blocks tagged with the shrine that carry an image. ?main says whether the shrine is the
  // document's main subject; the page uses it to leave out ads that only name the shrine in passing.
  ads: (ids) => `SELECT ?shrine ?block ?img ?doc ?main WHERE { ${values(ids)} ?block wdt:P21 ?shrine ; wdt:P200 ?img ; wdt:P24 ?doc .
  BIND(EXISTS { ?doc wdt:P77 ?shrine } AS ?main) }`,

  // The documents behind the statements and the advertisements: newspaper and date, or the interviewee.
  docs: (ids) => `SELECT DISTINCT ?shrine ?doc ?label ?date ?paper ?iv ?url WHERE { ${values(ids)}
  { { ?st ?ps ?shrine } UNION { ?shrine ?claim ?st } ?st prov:wasDerivedFrom ?ref . ?ref pr:P26 ?b . ?b wdt:P24 ?doc }
  UNION { ?b wdt:P21 ?shrine ; wdt:P200 ?img ; wdt:P24 ?doc }
  ?doc rdfs:label ?label .
  OPTIONAL { ?doc wdt:P98 ?date }
  OPTIONAL { ?doc wdt:P103 ?pp . ?pp rdfs:label ?paper }
  OPTIONAL { ?doc wdt:P13 ?i . ?i rdfs:label ?iv }
  OPTIONAL { ?doc wdt:P249 ?url } }`,

  // Sent to Wikidata, for people whose wikibase item has a Wikidata id but no thumbnail.
  wikidataImages: (ids) => `SELECT ?item ?img WHERE { VALUES ?item { ${ids.map((q) => "wd:" + q).join(" ")} } ?item wdt:P18 ?img }`,
};
