import type { ArchiveCase } from './evidenceFusion';
// Official HTML sources reviewed 2026-12-12; manual paraphrases, not cryptographically authenticated.
export const curatedArchive: ArchiveCase = {
  "title": "Cosco Busan: historical pollution proceedings (2007–2017 records)",
  "synthetic": false,
  "records": [
    {
      "id": "CB-1",
      "claim": "A marine oil spill occurred in November 2007",
      "publisher": "US Department of Justice",
      "origin": "criminal-proceedings",
      "reference": "https://www.justice.gov/archives/opa/pr/shipping-firm-sentenced-pay-10-million-causing-cosco-busan-oil-spill-and-coverup",
      "published": "2010-02-19",
      "stance": "supports",
      "note": "Sentencing announcement describes the historical discharge."
    },
    {
      "id": "CB-2",
      "claim": "A marine oil spill occurred in November 2007",
      "publisher": "NOAA",
      "origin": "environmental-assessment",
      "reference": "https://darrp.noaa.gov/oil-spills/assessing-cosco-busan-damage-10-years-ago",
      "published": "2017-11-06",
      "stance": "supports",
      "note": "Retrospective by an environmental scientist describes the spill and assessment."
    },
    {
      "id": "CB-3",
      "claim": "A $10 million criminal monetary penalty was imposed on the operator",
      "publisher": "US Department of Justice",
      "origin": "criminal-proceedings",
      "reference": "https://www.justice.gov/archives/opa/pr/shipping-firm-sentenced-pay-10-million-causing-cosco-busan-oil-spill-and-coverup",
      "published": "2010-02-19",
      "stance": "supports",
      "note": "DOJ reports the court sentence following a guilty plea."
    },
    {
      "id": "CB-4",
      "claim": "A $10 million criminal monetary penalty was imposed on the operator",
      "publisher": "US Department of Justice",
      "origin": "criminal-proceedings",
      "reference": "https://www.justice.gov/archives/opa/pr/ship-owners-and-operators-pay-44-million-damages-and-penalties-2007-san-francisco-oakland-bay",
      "published": "2011-09-19",
      "stance": "supports",
      "note": "Later announcement repeats the earlier criminal outcome; not a separate legal determination."
    },
    {
      "id": "CB-5",
      "claim": "A $44.4 million civil settlement was reported",
      "publisher": "US Department of Justice",
      "origin": "civil-settlement",
      "reference": "https://www.justice.gov/archives/opa/pr/ship-owners-and-operators-pay-44-million-damages-and-penalties-2007-san-francisco-oakland-bay",
      "published": "2011-09-19",
      "stance": "supports",
      "note": "Announcement describes a lodged consent decree, distinct from the criminal penalty."
    },
    {
      "id": "CB-6",
      "claim": "A $44.4 million civil settlement was reported",
      "publisher": "NOAA",
      "origin": "civil-settlement",
      "reference": "https://darrp.noaa.gov/oil-spills/remembering-cosco-busan-overview-2007-oil-spill",
      "published": "2017-11-03",
      "stance": "supports",
      "note": "NOAA retrospective describes the same settlement, not an independent legal outcome."
    }
  ,
{"id":"CB-7","claim":"A marine oil spill occurred in November 2007","publisher":"NTSB","origin":"ntsb-safety-investigation","reference":"https://www.ntsb.gov/investigations/AccidentReports/Reports/MAR0901.pdf","published":"2009-02-18","stance":"supports","note":"Report MAR-09/01 abstract independently documents the spill; safety investigation, not a criminal judgment."},
{"id":"CB-8","claim":"The NTSB issued safety recommendations","publisher":"NTSB","origin":"ntsb-safety-investigation","reference":"https://www.ntsb.gov/investigations/AccidentReports/Reports/MAR0901.pdf","published":"2009-02-18","stance":"supports","note":"The report abstract identifies safety recommendations. This is not a determination of criminal liability."}
]
} as ArchiveCase;

export const margaraArchive: ArchiveCase = {
  "title": "T/V Margara: historical coral restoration (2006–2021 records)",
  "synthetic": false,
  "records": [
    {
      "id": "MG-1",
      "claim": "Coral reef damage occurred in the 2006 grounding incident",
      "publisher": "NOAA",
      "origin": "noaa-trustee-assessment",
      "reference": "https://darrp.noaa.gov/ship-groundings/45m-primary-restoration-tv-margara-ship-grounding-site-puerto-rico",
      "published": "2019-08-27",
      "stance": "supports",
      "note": "NOAA describes reef injury and restoration needs despite prevention of an oil release."
    },
    {
      "id": "MG-2",
      "claim": "Coral reef damage occurred in the 2006 grounding incident",
      "publisher": "NOAA",
      "origin": "noaa-trustee-assessment",
      "reference": "https://darrp.noaa.gov/ship-groundings/trustees-release-final-compensatory-restoration-plan-tv-margara-incident",
      "published": "2021-12-09",
      "stance": "supports",
      "note": "Later restoration plan announcement describes damage associated with the response; same trustee assessment."
    },
    {
      "id": "MG-3",
      "claim": "An oil spill occurred during the 2006 grounding",
      "publisher": "NOAA",
      "origin": "noaa-trustee-assessment",
      "reference": "https://darrp.noaa.gov/ship-groundings/45m-primary-restoration-tv-margara-ship-grounding-site-puerto-rico",
      "published": "2019-08-27",
      "stance": "contradicts",
      "note": "NOAA explicitly reports that response efforts prevented an oil spill."
    },
    {
      "id": "MG-4",
      "claim": "Restoration funding was provided in 2019",
      "publisher": "NOAA",
      "origin": "noaa-trustee-assessment",
      "reference": "https://darrp.noaa.gov/ship-groundings/45m-primary-restoration-tv-margara-ship-grounding-site-puerto-rico",
      "published": "2019-08-27",
      "stance": "supports",
      "note": "NOAA reports approximately $4.4 million from the National Pollution Funds Center for primary restoration."
    },
    {
      "id": "MG-5",
      "claim": "A final compensatory restoration plan was released in 2021",
      "publisher": "NOAA",
      "origin": "noaa-trustee-assessment",
      "reference": "https://darrp.noaa.gov/ship-groundings/trustees-release-final-compensatory-restoration-plan-tv-margara-incident",
      "published": "2021-12-09",
      "stance": "supports",
      "note": "Joint trustee plan release concerns restoring injured resources; it is not a criminal judgment."
    }
  ]
} as ArchiveCase;
export const curatedArchives = [curatedArchive,margaraArchive] as const;
