// Curated launch site coordinates (SATCAT codes) and launch vehicle metadata
// for Norwegian satellites. Used both in the info panel telemetry and by the
// interactive 3D "How it reached orbit" launch & insertion visualizer.

export const LAUNCH_SITES = {
  AFWTR: {
    code: 'AFWTR',
    name: { no: 'Vandenberg Space Force Base', en: 'Vandenberg Space Force Base' },
    country: { no: 'California, USA', en: 'California, USA' },
    lat: 34.632,
    lon: -120.611,
    altM: 110,
    note: {
      no: 'Hovedbase for polare og solsynkrone oppskytninger rett sørover over Stillehavet uten å fly over bebodde områder.',
      en: 'Primary US polar & sun-synchronous launchpad — rockets fly south over the open Pacific without crossing populated areas.',
    },
  },
  AFETR: {
    code: 'AFETR',
    name: { no: 'Cape Canaveral Space Force Station', en: 'Cape Canaveral Space Force Station' },
    country: { no: 'Florida, USA', en: 'Florida, USA' },
    lat: 28.562,
    lon: -80.577,
    altM: 10,
    note: {
      no: 'Sender både ekvatoriale oppskytninger østover og polare rideshare-oppdrag via en sørlig dogleg-manøver langs østkysten.',
      en: 'Launches eastward equatorial missions as well as polar rideshares using a southern coastal dogleg maneuver.',
    },
  },
  FRGUI: {
    code: 'FRGUI',
    name: { no: 'Centre Spatial Guyanais (Kourou)', en: 'Guiana Space Centre (Kourou)' },
    country: { no: 'Fransk Guyana', en: 'French Guiana' },
    lat: 5.236,
    lon: -52.769,
    altM: 15,
    note: {
      no: 'Europas romhavn kun 5° nord for ekvator — gir maksimal drahjelp fra jordrotasjonen (463 m/s) til geostasjonær bane, og fri korridor nordover til polare baner.',
      en: 'Europe’s spaceport just 5° north of the equator — maximizes Earth’s rotational boost (463 m/s) for GEO while also offering an open northward polar corridor.',
    },
  },
  TYMSC: {
    code: 'TYMSC',
    name: { no: 'Bajkonur kosmodrom', en: 'Baikonur Cosmodrome' },
    country: { no: 'Kasakhstan', en: 'Kazakhstan' },
    lat: 45.965,
    lon: 63.305,
    altM: 90,
    note: {
      no: 'Historisk romhavn på steppen i Kasakhstan, brukt til oppskytning av både Thor 5 (Proton-M) og NorSat-1/2 (Sojuz-2.1a).',
      en: 'Historic launch complex on the Kazakh steppe, used for both Thor 5 (Proton-M) and NorSat-1/2 (Soyuz-2.1a).',
    },
  },
  SRILR: {
    code: 'SRILR',
    name: { no: 'Satish Dhawan Space Centre', en: 'Satish Dhawan Space Centre' },
    country: { no: 'Sriharikota, India', en: 'Sriharikota, India' },
    lat: 13.720,
    lon: 80.230,
    altM: 10,
    note: {
      no: 'Indias hovedromhavn ved Bengalbukta — herfra skjøt PSLV opp Norges aller første nasjonale satellitt, AISSat-1, i 2010.',
      en: 'India’s primary orbital launch center on the Bay of Bengal — where PSLV launched Norway’s very first national satellite, AISSat-1, in 2010.',
    },
  },
  PLMSC: {
    code: 'PLMSC',
    name: { no: 'Plesetsk kosmodrom', en: 'Plesetsk Cosmodrome' },
    country: { no: 'Russland', en: 'Russia' },
    lat: 62.927,
    lon: 40.577,
    altM: 130,
    note: {
      no: 'Nordlig romhavn brukt for høyinklinasjons- og polare baner.',
      en: 'Northern launch site used for high-inclination and polar orbits.',
    },
  },
  ANDOYA: {
    code: 'ANDOYA',
    name: { no: 'Andøya Spaceport', en: 'Andøya Spaceport' },
    country: { no: 'Nordland, Norge', en: 'Nordland, Norway' },
    lat: 69.294,
    lon: 16.020,
    altM: 10,
    note: {
      no: 'Fastlands-Europas første operative romhavn for småsatellitter i polar og solsynkron bane over Norskehavet.',
      en: 'Mainland Europe’s first operational orbital spaceport for launching smallsats into polar and sun-synchronous orbits over the Norwegian Sea.',
    },
  },
};

/**
 * Curated launch vehicle, rideshare/flight designation, mass, bus, and RF band
 * details per NORAD ID. Anything newly discovered gets a sensible fallback from
 * its SATCAT launchSite + orbital regime.
 */
export const LAUNCH_DETAILS = {
  // Thor GEO fleet
  32487: {
    vehicle: 'Proton-M / Breeze-M',
    mission: 'ILS Proton Thor 5',
    massKg: 1960,
    bus: 'STAR-2 (Orbital)',
    bands: 'Ku-band',
    profile: 'geo',
  },
  36033: {
    vehicle: 'Ariane 5 ECA',
    mission: 'VA192 (NSS-12 / Thor 6)',
    massKg: 3050,
    bus: 'Spacebus 4000B2',
    bands: 'Ku-band',
    profile: 'geo',
  },
  40613: {
    vehicle: 'Ariane 5 ECA',
    mission: 'VA222 (Thor 7 / SICRAL 2)',
    massKg: 4600,
    bus: 'SSL-1300',
    bands: 'Ka-band HTS / Ku-band',
    profile: 'geo',
  },

  // NorSat series
  42826: {
    vehicle: 'Soyuz-2.1a / Fregat-M',
    mission: 'Kanopus-V-IK rideshare',
    massKg: 16,
    bus: 'UTIAS-SFL NEMO',
    bands: 'VHF (AIS) / S-band',
    profile: 'sso',
  },
  42828: {
    vehicle: 'Soyuz-2.1a / Fregat-M',
    mission: 'Kanopus-V-IK rideshare',
    massKg: 16,
    bus: 'UTIAS-SFL NEMO',
    bands: 'VHF (AIS/VDES) / S-band',
    profile: 'sso',
  },
  48272: {
    vehicle: 'Vega',
    mission: 'VV18 (Pléiades Neo 3 rideshare)',
    massKg: 16,
    bus: 'UTIAS-SFL NEMO',
    bands: 'VHF (AIS) / X-band radar RX / S-band',
    profile: 'sso',
  },
  62702: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-12',
    massKg: 35,
    bus: 'UTIAS-SFL DEFIANT',
    bands: 'VHF (AIS) / Optical / S- & X-band',
    profile: 'sso',
  },

  // HYPSO (NTNU)
  51053: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-3',
    massKg: 6.8,
    bus: '6U CubeSat (NanoAvionics)',
    bands: 'S-band / UHF',
    profile: 'sso',
  },
  60531: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-11',
    massKg: 7.5,
    bus: '6U CubeSat (NanoAvionics)',
    bands: 'S-band / SDR UHF/VHF',
    profile: 'sso',
  },

  // FFI / Military
  52161: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-4',
    massKg: 8,
    bus: '6U CubeSat (Kongsberg NanoAvionics)',
    bands: 'UHF tactical comms / S-band',
    profile: 'sso',
  },
  55015: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-6',
    massKg: 8,
    bus: '6U CubeSat (Brik-II / MilSpace2)',
    bands: 'RF monitoring / S-band',
    profile: 'sso',
  },
  55093: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-6',
    massKg: 8,
    bus: '6U CubeSat (MilSpace2)',
    bands: 'RF monitoring / S-band',
    profile: 'sso',
  },

  // Space Norway ASBM HEO pair
  60422: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'ASBM Dedicated Polar HEO',
    massKg: 2100,
    bus: 'Northrop Grumman GEOStar-3',
    bands: 'Ka-band / X-band / EHF (EPS-R)',
    profile: 'heo',
  },
  60423: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'ASBM Dedicated Polar HEO',
    massKg: 2100,
    bus: 'Northrop Grumman GEOStar-3',
    bands: 'Ka-band / X-band / EHF (EPS-R)',
    profile: 'heo',
  },

  // Arctic Weather Satellite
  60543: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-11',
    massKg: 125,
    bus: 'OHB Sweden InnoSat',
    bands: '50–325 GHz Microwave Sounder / X- & S-band',
    profile: 'sso',
  },

  // Kongsberg Arvaker maritime constellation
  63252: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-13',
    massKg: 30,
    bus: 'Kongsberg Microsat',
    bands: 'AIS / RF Surveillance / S- & X-band',
    profile: 'sso',
  },
  64566: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-14',
    massKg: 30,
    bus: 'Kongsberg Microsat',
    bands: 'AIS / RF Surveillance / S- & X-band',
    profile: 'sso',
  },
  64567: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-14',
    massKg: 30,
    bus: 'Kongsberg Microsat',
    bands: 'AIS / RF Surveillance / S- & X-band',
    profile: 'sso',
  },

  // AISSat & MIMIR
  68454: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-16',
    massKg: 12,
    bus: 'Microsat (AIS)',
    bands: 'VHF (AIS) / S-band',
    profile: 'sso',
  },
  68490: {
    vehicle: 'Falcon 9 Block 5',
    mission: 'Transporter-16',
    massKg: 15,
    bus: 'Smallsat',
    bands: 'S-band / X-band',
    profile: 'sso',
  },
  36797: {
    vehicle: 'PSLV-CA',
    mission: 'PSLV-C15 (Cartosat-2B rideshare)',
    massKg: 6.5,
    bus: 'UTIAS-SFL GNB (20 cm cube)',
    bands: 'VHF (AIS) / S-band',
    profile: 'sso',
  },
  40075: {
    vehicle: 'Soyuz-2.1b / Fregat-M',
    mission: 'Meteor-M N2 rideshare',
    massKg: 6.5,
    bus: 'UTIAS-SFL GNB (20 cm cube)',
    bands: 'VHF (AIS) / S-band',
    profile: 'sso',
  },
};

/** Resolve a SATCAT launch site code to its full site object (or fallback). */
export function launchSiteFor(code) {
  if (code && LAUNCH_SITES[code]) return LAUNCH_SITES[code];
  // Default fallback to Vandenberg for unknown polar launches
  return {
    code: code || 'UNK',
    name: { no: code || 'Ukjent oppskytningsbase', en: code || 'Unknown launch site' },
    country: { no: 'Internasjonal', en: 'International' },
    lat: 34.632,
    lon: -120.611,
    altM: 100,
    note: {
      no: 'Oppskytningssted fra SATCAT-katalogen.',
      en: 'Launch site recorded in the SATCAT catalog.',
    },
  };
}

/** Resolve curated or inferred launch info for any satellite record + elements. */
export function launchInfoFor(record, elements) {
  const site = launchSiteFor(record.launchSite);
  const curated = LAUNCH_DETAILS[record.noradId];
  let profile = curated?.profile;
  if (!profile) {
    if (elements.orbitRegime === 'GEO') profile = 'geo';
    else if (elements.orbitRegime === 'HEO') profile = 'heo';
    else profile = 'sso';
  }
  return {
    site,
    profile,
    vehicle: curated?.vehicle ?? (record.launchSite === 'AFWTR' || record.launchSite === 'AFETR' ? 'Orbital Launch Vehicle' : 'Orbital Launch Vehicle'),
    mission: curated?.mission ?? null,
    massKg: curated?.massKg ?? null,
    bus: curated?.bus ?? null,
    bands: curated?.bands ?? null,
  };
}
