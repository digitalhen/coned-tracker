// Human names for districts. Community boards are known by their neighborhoods, not their numbers.

export const BOROUGHS: Record<string, string> = {
  '1': 'Manhattan', '2': 'Bronx', '3': 'Brooklyn', '4': 'Queens', '5': 'Staten Island',
};

export const CB_NAMES: Record<string, string> = {
  '101': 'Financial District, Battery Park City and Tribeca',
  '102': 'Greenwich Village, SoHo and the West Village',
  '103': 'Lower East Side, East Village and Chinatown',
  '104': 'Chelsea and Hell’s Kitchen',
  '105': 'Midtown, Flatiron and Union Square',
  '106': 'Stuyvesant Town, Gramercy, Murray Hill and Turtle Bay',
  '107': 'Upper West Side',
  '108': 'Upper East Side and Roosevelt Island',
  '109': 'Morningside Heights, Hamilton Heights and Manhattanville',
  '110': 'Central Harlem',
  '111': 'East Harlem',
  '112': 'Washington Heights and Inwood',
  '201': 'Mott Haven, Port Morris and Melrose',
  '202': 'Hunts Point and Longwood',
  '203': 'Morrisania, Crotona Park East and Claremont',
  '204': 'Highbridge and Concourse',
  '205': 'Fordham, Morris Heights and University Heights',
  '206': 'Belmont, East Tremont and West Farms',
  '207': 'Bedford Park, Norwood and Kingsbridge Heights',
  '208': 'Riverdale, Kingsbridge and Marble Hill',
  '209': 'Parkchester, Soundview and Castle Hill',
  '210': 'Throgs Neck, Co-op City and City Island',
  '211': 'Morris Park, Pelham Parkway and Allerton',
  '212': 'Wakefield, Williamsbridge and Eastchester',
  '301': 'Williamsburg and Greenpoint',
  '302': 'Downtown Brooklyn, Brooklyn Heights and Fort Greene',
  '303': 'Bedford-Stuyvesant',
  '304': 'Bushwick',
  '305': 'East New York and Cypress Hills',
  '306': 'Park Slope, Carroll Gardens and Red Hook',
  '307': 'Sunset Park and Windsor Terrace',
  '308': 'Crown Heights North and Prospect Heights',
  '309': 'Crown Heights South, Prospect Lefferts Gardens and Wingate',
  '310': 'Bay Ridge and Dyker Heights',
  '311': 'Bensonhurst, Bath Beach and Gravesend',
  '312': 'Borough Park, Kensington and Midwood',
  '313': 'Coney Island, Brighton Beach and Sea Gate',
  '314': 'Flatbush and Midwood',
  '315': 'Sheepshead Bay, Gerritsen Beach and Homecrest',
  '316': 'Brownsville and Ocean Hill',
  '317': 'East Flatbush, Farragut and Rugby',
  '318': 'Canarsie, Flatlands and Marine Park',
  '401': 'Astoria and Long Island City',
  '402': 'Sunnyside, Woodside and Long Island City',
  '403': 'Jackson Heights, East Elmhurst and North Corona',
  '404': 'Elmhurst and Corona',
  '405': 'Ridgewood, Maspeth, Middle Village and Glendale',
  '406': 'Forest Hills and Rego Park',
  '407': 'Flushing, College Point and Whitestone',
  '408': 'Fresh Meadows, Briarwood and Jamaica Estates',
  '409': 'Kew Gardens, Richmond Hill and Woodhaven',
  '410': 'Ozone Park, Howard Beach and South Ozone Park',
  '411': 'Bayside, Douglaston and Little Neck',
  '412': 'Jamaica, Hollis and St. Albans',
  '413': 'Queens Village, Cambria Heights, Laurelton and Rosedale',
  '414': 'The Rockaways and Broad Channel',
  '501': 'St. George, Stapleton and Port Richmond',
  '502': 'New Springville, South Beach and Todt Hill',
  '503': 'Tottenville, Great Kills and Annadale',
};

export function cbLabel(id: string): string {
  return `${BOROUGHS[id[0]] ?? ''} Community Board ${Number(id.slice(1))}`;
}

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bOf\b/g, 'of');
}
