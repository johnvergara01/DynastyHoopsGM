import { Player, PlayerContract, PlayerRatings, Position, SeasonStats, Team, DefensiveSchemeStyle, TeamLogoShape } from './types';
import { offStyleOf, OffStyle, profileForRoster, strategyForStyles, suggestedStrategy } from './teamStyle';
import {
  BASE_SALARY_CAP,
  buildContract,
  estimateFreeAgentSalary,
  getContractCapHit,
  getSalaryFloor,
  getYearsInLeague,
  marketSalaryCurve,
  maxAgeForOverall,
  MAX_SALARY,
  MIN_SALARY,
  MIN_VETERAN_SALARY,
  TRADE_STAR_OVR,
  VETERAN_MINIMUM_YEARS,
} from './gmActions';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

const FIRST_NAMES = [
  'Marcus', 'Devon', 'Julian', 'Tariq', 'Nikola', 'Isaiah', 'Caleb', 'Malik', 'Lukas', 'Darius',
  'Jalen', 'Andre', 'Kobe', 'Mateo', 'Rami', 'Soren', 'Trevon', 'Dante', 'Kieran', 'Gavin',
  'Zion', 'Eli', 'Miles', 'Coby', 'Cam', 'Jaden', 'Tyrese', 'Cole', 'Evan', 'Lamar',
  'Noah', 'Owen', 'Grant', 'Cedric', 'Benoit', 'Tomas', 'Kenji', 'Declan', 'Rory', 'Hector',
  'Amari', 'Deandre', 'Jabari', 'Keegan', 'Moussa', 'Yves', 'Felix', 'Osman', 'Rayan', 'Zayd',
  'Anthony', 'Bam', 'Brandin', 'CJ', 'Chet', 'Derrick', 'Domantas', 'Dray', 'Dylan', 'Fred',
  'Gabe', 'Giannis', 'Ja', 'Jarrett', 'Jaylen', 'Jock', 'Jonas', 'Josh', 'Keldon', 'Klay',
  'Kyrie', 'Lauri', 'LeBron', 'Luka', 'Mikal', 'Monte', 'Myles', 'Pascal', 'Peyton', 'RJ',
  'Rudy', 'Santi', 'Scottie', 'Stephon', 'Tay', 'Trae', 'Tyler', 'Victor', 'Wendell', 'Xavier',
  'Yanis', 'Zach', 'Aaron', 'Adrian', 'Alex', 'Alperen', 'Anfernee', 'Austin', 'Bennedict', 'Bo',
  'Brandon', 'Brook', 'Cade', 'Caris', 'Chimezie', 'Collin', 'Conley', 'Day\'Ron', 'Deni', 'Devin',
  'Dom', 'Drake', 'Eric', 'Franz', 'Gary', 'Grayson', 'Herbert', 'Immanuel', 'Jabari', 'Jaren',
];

const LAST_NAMES = [
  'Vance', 'Brooks', 'Mercer', 'Alvarez', 'Kovac', 'Sterling', 'Thornton', 'Okafor', 'Lindqvist', 'Gobert',
  'Hayes', 'Keller', 'Bautista', 'Morales', 'Sato', 'Reyes', 'Walsh', 'Patel', 'Bennett', 'Kowalski',
  'Bauer', 'Diaz', 'Foster', 'Gomez', 'Howard', 'Jenkins', 'Kim', 'Lopez', 'Miller', 'Nelson',
  'Ortiz', 'Park', 'Quinn', 'Ross', 'Santos', 'Turner', 'Vega', 'Walker', 'Young', 'Ziegler',
  'Abdul', 'Acheampong', 'Adams', 'Agbaje', 'Aiyuk', 'Anderson', 'Antetokounmpo', 'Armstrong', 'Asik',
  'Atkins', 'Avery', 'Bach', 'Baker', 'Banks', 'Barrett', 'Bass', 'Battle', 'Baxley', 'Bean',
  'Beasley', 'Beck', 'Bell', 'Bello', 'Bey', 'Bibbs', 'Bird', 'Black', 'Blake', 'Bolivar',
  'Bone', 'Booker', 'Boone', 'Boswell', 'Bowen', 'Boyd', 'Bradley', 'Bragg', 'Branch', 'Briscoe',
  'Broome', 'Brown', 'Bryant', 'Buckley', 'Bullock', 'Burns', 'Burton', 'Butler', 'Byrd', 'Caldwell',
  'Calhoun', 'Calloway', 'Camacho', 'Cameron', 'Campbell', 'Cane', 'Carter', 'Cash', 'Castillo',
  'Chandler', 'Chapman', 'Chase', 'Chen', 'Cher', 'Chevalier', 'Chisolm', 'Christie', 'Clarke', 'Clay',
  'Clifford', 'Coffey', 'Cohen', 'Coleman', 'Collier', 'Compton', 'Conley', 'Cook', 'Copeland', 'Corrigan',
  'Cortez', 'Cousins', 'Craig', 'Cross', 'Cruz', 'Cunningham', 'Curley', 'Curry', 'Curtis', 'Cutler',
  'Dailey', 'Dame', 'Dantley', 'Davis', 'Dawson', 'De Araujo', 'De La Cruz', 'Decker', 'Delgado', 'Dempsey',
  'Denton', 'Desrosiers', 'Devine', 'Dixon', 'Dobbins', 'Dockery', 'Dolan', 'Donovan', 'Dorsey', 'Douglas',
  'Drummond', 'Dudley', 'Duncan', 'Dunbar', 'Durant', 'Duval', 'Dwyer', 'Eagles', 'Easton',
  'Edwards', 'Egan', 'Ekeler', 'Ellison', 'Ellis', 'Emery', 'Emeka', 'Ennis', 'Enyiocha', 'Ervin',
  'Esposito', 'Ewing', 'Ezell', 'Fairchild', 'Falk', 'Farmer', 'Faulkner', 'Fernandez', 'Ferris', 'Fielder',
  'Finch', 'Fischer', 'Fitzgerald', 'Fleming', 'Flores', 'Flynn', 'Foreman', 'Forrest', 'Fountain', 'Fox',
  'Frances', 'Franklin', 'Frazier', 'Freeman', 'Frost', 'Frye', 'Fuller', 'Funches', 'Furman', 'Gaines',
  'Gallagher', 'Galloway', 'Gant', 'Garcia', 'Gardner', 'Garrett', 'Garrison', 'Gauthier', 'Gearhart', 'George',
  'Gibbs', 'Gibson', 'Gilbert', 'Giles', 'Gill', 'Gillespie', 'Glenn', 'Godfrey', 'Goldman', 'Goodman',
  'Gordon', 'Graham', 'Grant', 'Graves', 'Grayson', 'Green', 'Greene', 'Griffin', 'Griffith', 'Groves',
  'Guerrero', 'Guilfoyle', 'Gunter', 'Gutierrez', 'Haines', 'Haley', 'Hamilton', 'Hampton', 'Han', 'Hardaway',
  'Harding', 'Hargrove', 'Harmon', 'Harris', 'Harrison', 'Hart', 'Harvey', 'Hawkins', 'Hayden', 'Henderson',
  'Hendrix', 'Herrera', 'Hickman', 'Higgins', 'Hill', 'Hines', 'Hobbs', 'Hoffman', 'Hogan', 'Holland',
  'Holloway', 'Holmes', 'Holt', 'Hook', 'Hoover', 'Hornsby', 'Houck', 'Hubbard', 'Hudson', 'Hughes',
  'Hull', 'Hunt', 'Huntley', 'Huskins', 'Hutchinson', 'Hyde', 'Iglesias', 'Ingram', 'Ireland', 'Irving',
  'Isbell', 'Izzo', 'Jackson', 'Jacobs', 'Jaffe', 'James', 'Jarvis', 'Jean-Baptiste', 'Jefferson', 'Jennings',
  'Jimenez', 'Johnson', 'Johnston', 'Jones', 'Jordan', 'Joseph', 'Joyce', 'Judge', 'Kane',
  'Kavanagh', 'Kemp', 'Kendrick', 'Kennedy', 'Kerr', 'Keys', 'Kidd', 'Kilmer',
  'King', 'Kinney', 'Kirk', 'Kirkland', 'Kissel', 'Knight', 'Kobe', 'Koch', 'Kruger', 'Kucharski',
  'LaBella', 'Lambert', 'Lane', 'Lang', 'Langford', 'Larkin', 'Larson', 'Lawrence', 'Lawson', 'Leach',
  'Lee', 'Leonard', 'Lester', 'Lewis', 'Lindberg', 'Lindsey', 'Little', 'Livingston', 'Lloyd', 'Logan',
  'Long', 'Love', 'Lowery', 'Lucas', 'Lynch', 'Mabee', 'MacDonald', 'Mack', 'Madison',
  'Mahoney', 'Major', 'Malone', 'Mann', 'Manning', 'Marquez', 'Marsh', 'Marshall', 'Martin', 'Martinez',
  'Maslin', 'Massie', 'Mathis', 'Matthews', 'Maxwell', 'May', 'McAllister', 'McBride', 'McCall', 'McCarthy',
  'McClain', 'McConnell', 'McCoy', 'McDermott', 'McDonald', 'McGee', 'McGrath', 'McKay', 'McKinney', 'McLean',
  'McLeod', 'McMahon', 'McNeil', 'Meadows', 'Means', 'Medina', 'Meeks', 'Mejia', 'Melton',   'Mendoza', 'Merritt', 'Meyer', 'Miles', 'Mills', 'Molina', 'Monroe', 'Montgomery', 'Moore', 'Mora',
  'Moreland', 'Morrison', 'Morrissey', 'Moses', 'Mosley', 'Moss', 'Muller', 'Munoz', 'Murphy', 'Murray',
  'Musselman', 'Nabors', 'Nakamura', 'Napier', 'Nash', 'Navarro', 'Neal', 'Neely', 'Newman',
  'Newton', 'Nguyen', 'Nichols', 'Nightingale', 'Niles', 'Noble', 'Nolan', 'Norris', 'North', 'Nunn',
  'Obi', 'Obrien', 'Odell', 'Ogden', 'O\'Brien', 'Olson', 'Olsen', 'Omar',
  'Oneal', 'Opala', 'Ortega', 'Osborne', 'Osei', 'Owen', 'Pace', 'Packer', 'Page',
  'Palmer', 'Parker', 'Parsons', 'Patterson', 'Patton', 'Pauley', 'Payne', 'Pearson', 'Peebles', 'Pena',
  'Pennington', 'Perkins', 'Perrin', 'Perry', 'Person', 'Peterson', 'Phelps', 'Pickett', 'Pierce', 'Pike',
  'Pinckney', 'Pinto', 'Pittman', 'Plummer', 'Poole', 'Porter', 'Posey', 'Potter', 'Powell', 'Pratt',
  'Preston', 'Prince', 'Prior', 'Pruitt', 'Puckett', 'Pulley', 'Quintero', 'Ramirez', 'Randolph', 'Ransom',
  'Ratliff', 'Ray', 'Raymond', 'Redmond', 'Reed', 'Reeves', 'Reid', 'Rhodes', 'Rice', 'Richards',
  'Richardson', 'Riddle', 'Riggins', 'Riley', 'Rios', 'Ripley', 'Rivera', 'Robbins', 'Roberson', 'Roberts',
  'Robertson', 'Robinson', 'Rogers', 'Rojas', 'Rollins', 'Romano', 'Rooker', 'Rooney', 'Rosario', 'Rosen',
  'Roth', 'Rowe', 'Rowland', 'Royce', 'Ruiz', 'Runyon', 'Russell', 'Ryan', 'Sampson',
  'Sanchez', 'Sanders', 'Sanford', 'Santana', 'Santiago', 'Sarmiento', 'Savage', 'Sawyer', 'Schmidt',
  'Schneider', 'Scott', 'Scruggs', 'Seabrook', 'Sears', 'Sellers', 'Settles', 'Shade', 'Shannon', 'Sharp',
  'Shaw', 'Shea', 'Sheffield', 'Shepard', 'Shephard', 'Sheridan', 'Sherman', 'Shields', 'Short', 'Shuler',
  'Sikes', 'Silva', 'Simmons', 'Simpson', 'Singleton', 'Slater', 'Slayton', 'Smart', 'Smith', 'Snipes',
  'Snow', 'Snyder', 'Solis', 'Soto', 'South', 'Spencer', 'St. John', 'Stallworth', 'Stanley',
  'Stanton', 'Starks', 'Starr', 'Steele', 'Stephens', 'Stevens', 'Stewart', 'Stone', 'Stout', 'Strickland',
  'Strong', 'Stuart', 'Styles', 'Suggs', 'Sumner', 'Sutton', 'Sweeney', 'Swift', 'Sykes', 'Talley',
  'Tanner', 'Tapley', 'Taylor', 'Temple', 'Tennant', 'Terrell', 'Thompson', 'Thorne', 'Thorpe', 'Tiller',
  'Todd', 'Townsend', 'Travis', 'Trevino', 'Trice', 'Triplett', 'Trujillo', 'Trull', 'Tucker', 'Turpin',
  'Tyler', 'Tyson', 'Underwood', 'Valdez', 'Valentine', 'Valerio', 'VanDyke',
  'Venable', 'Ventura', 'Verdugo', 'Vickers', 'Vincent', 'Volpe', 'Wade', 'Wagner', 'Wainwright', 'Wakefield',
  'Wallace', 'Walls', 'Walters', 'Walton', 'Warfield', 'Warner', 'Warren', 'Washington', 'Watkins',
  'Watson', 'Watts', 'Wayne', 'Webb', 'Webster', 'Weeks', 'Weiss', 'Welch', 'Wells', 'West',
  'Westbrook', 'Wheeler', 'Whitaker', 'White', 'Whitfield', 'Whitley', 'Whittaker', 'Wiggins', 'Wilcox', 'Wiley',
  'Wilkerson', 'Will', 'Williams', 'Willis', 'Wilson', 'Winters', 'Wirth', 'Wise', 'Witherspoon', 'Wolf',
  'Wolfe', 'Womack', 'Wood', 'Woodard', 'Woodson', 'Woods', 'Wright', 'Wyatt', 'Yates',
  'Zamora', 'Zanders', 'Zell', 'Zepeda', 'Zhang', 'Zimmerman', 'Zorn', 'Zuniga',
];

const FIRST_NAME_POOL = [...new Set(FIRST_NAMES)];
const LAST_NAME_POOL = [...new Set(LAST_NAMES)];

/** Draw a first+last name pair that hasn't been used this league. */
function drawName(usedNames: Set<string>): { firstName: string; lastName: string } {
  for (let i = 0; i < 200; i++) {
    const firstName = pick(FIRST_NAME_POOL);
    const lastName = pick(LAST_NAME_POOL);
    const key = `${firstName} ${lastName}`.toLowerCase();
    if (!usedNames.has(key)) {
      usedNames.add(key);
      return { firstName, lastName };
    }
  }
  // Random retries were unlucky: scan the pool for any unused pair.
  for (const firstName of FIRST_NAME_POOL) {
    for (const lastName of LAST_NAME_POOL) {
      const key = `${firstName} ${lastName}`.toLowerCase();
      if (!usedNames.has(key)) {
        usedNames.add(key);
        return { firstName, lastName };
      }
    }
  }
  // Every pair is used (very large league): repeat a name but keep the set accurate.
  const firstName = pick(FIRST_NAME_POOL);
  const lastName = pick(LAST_NAME_POOL);
  usedNames.add(`${firstName} ${lastName}`.toLowerCase());
  return { firstName, lastName };
}

const CITIES: {
  city: string;
  name: string;
  /** 3-letter scoreboard code (city based). */
  abbr: string;
  /** Name acronym shown on the team logo (city + nickname initials). */
  monogram: string;
  conf: 'East' | 'West';
  primary: string;
  secondary: string;
  shape: TeamLogoShape;
}[] = [
  // Colors are inspired by the real-life NBA team in each city. Logo
  // monograms are the team's name acronym; shapes are picked to match the name.
  { city: 'Dallas', name: 'Wranglers', abbr: 'DAL', monogram: 'DW', conf: 'West', primary: '#00538C', secondary: '#B8A26B', shape: 'shield' },
  { city: 'Chicago', name: 'Wind', abbr: 'CHI', monogram: 'CW', conf: 'East', primary: '#CE1141', secondary: '#000000', shape: 'banner' },
  { city: 'Denver', name: 'Summit', abbr: 'DEN', monogram: 'DS', conf: 'West', primary: '#0E2240', secondary: '#FEC524', shape: 'triangle' },
  { city: 'Boston', name: 'Forge', abbr: 'BOS', monogram: 'BF', conf: 'East', primary: '#007A33', secondary: '#BA9653', shape: 'hexagon' },
  { city: 'San Francisco', name: 'Seals', abbr: 'SFS', monogram: 'SFS', conf: 'West', primary: '#1D428A', secondary: '#FFC72C', shape: 'circle' },
  { city: 'Houston', name: 'Roughnecks', abbr: 'HOU', monogram: 'HR', conf: 'West', primary: '#CE1141', secondary: '#000000', shape: 'octagon' },
  { city: 'Toronto', name: 'Towers', abbr: 'TOR', monogram: 'TT', conf: 'East', primary: '#753BBD', secondary: '#CE1141', shape: 'circle' },
  { city: 'Phoenix', name: 'Firebirds', abbr: 'PHX', monogram: 'PF', conf: 'West', primary: '#1D1160', secondary: '#E56020', shape: 'diamond' },
  { city: 'Los Angeles', name: 'Stars', abbr: 'LAS', monogram: 'LAS', conf: 'West', primary: '#552583', secondary: '#FDB927', shape: 'star' },
  { city: 'Memphis', name: 'Blues', abbr: 'MEM', monogram: 'MB', conf: 'West', primary: '#5D76A9', secondary: '#F5B112', shape: 'circle' },
  { city: 'Philadelphia', name: 'Liberty', abbr: 'PHI', monogram: 'PL', conf: 'East', primary: '#006BB6', secondary: '#ED174C', shape: 'shield' },
  { city: 'Minneapolis', name: 'Frost', abbr: 'MIN', monogram: 'MF', conf: 'West', primary: '#0C2340', secondary: '#78BE20', shape: 'diamond' },
  { city: 'Miami', name: 'Tides', abbr: 'MIA', monogram: 'MT', conf: 'East', primary: '#98002E', secondary: '#F9A01B', shape: 'shield' },
  { city: 'Milwaukee', name: 'Brewmasters', abbr: 'MIL', monogram: 'MBR', conf: 'East', primary: '#00471B', secondary: '#EEE1C6', shape: 'circle' },
  { city: 'New Orleans', name: 'Crescent', abbr: 'NOC', monogram: 'NOC', conf: 'West', primary: '#0C2340', secondary: '#C8102E', shape: 'circle' },
  { city: 'Charlotte', name: 'Speed', abbr: 'CHA', monogram: 'CS', conf: 'East', primary: '#00788C', secondary: '#1D1160', shape: 'circle' },
  { city: 'Cleveland', name: 'Rockers', abbr: 'CLE', monogram: 'CR', conf: 'East', primary: '#860038', secondary: '#FDBB30', shape: 'star' },
  { city: 'Oklahoma City', name: 'Bison', abbr: 'OKC', monogram: 'OCB', conf: 'West', primary: '#007AC1', secondary: '#EF3B24', shape: 'octagon' },
  { city: 'Detroit', name: 'Foundry', abbr: 'DET', monogram: 'DF', conf: 'East', primary: '#C8102E', secondary: '#1D42BA', shape: 'hexagon' },
  { city: 'Inglewood', name: 'Aviators', abbr: 'ING', monogram: 'IA', conf: 'West', primary: '#C8102E', secondary: '#1D428A', shape: 'circle' },
  { city: 'Portland', name: 'Pioneers', abbr: 'POR', monogram: 'PP', conf: 'West', primary: '#E03A3E', secondary: '#000000', shape: 'diamond' },
  { city: 'Brooklyn', name: 'Bridges', abbr: 'BKN', monogram: 'BB', conf: 'East', primary: '#000000', secondary: '#FFFFFF', shape: 'circle' },
  { city: 'Sacramento', name: 'Gold', abbr: 'SAC', monogram: 'SG', conf: 'West', primary: '#5A2D81', secondary: '#63727A', shape: 'shield' },
  { city: 'Orlando', name: 'Orbit', abbr: 'ORL', monogram: 'OO', conf: 'East', primary: '#0077C0', secondary: '#C4CED4', shape: 'circle' },
  { city: 'Washington', name: 'Capitol', abbr: 'WAS', monogram: 'WC', conf: 'East', primary: '#002B5C', secondary: '#E31837', shape: 'banner' },
  { city: 'New York', name: 'Empire', abbr: 'NYK', monogram: 'NYE', conf: 'East', primary: '#006BB6', secondary: '#F58426', shape: 'shield' },
  { city: 'San Antonio', name: 'Missions', abbr: 'SAS', monogram: 'SAM', conf: 'West', primary: '#000000', secondary: '#C4CED4', shape: 'banner' },
  { city: 'Indianapolis', name: 'Racers', abbr: 'IND', monogram: 'IR', conf: 'East', primary: '#002D62', secondary: '#FDBB30', shape: 'diamond' },
  { city: 'Atlanta', name: 'Phoenix', abbr: 'ATL', monogram: 'AP', conf: 'East', primary: '#E03A3E', secondary: '#C1D32F', shape: 'star' },
  { city: 'Salt Lake City', name: 'Alpine', abbr: 'SLC', monogram: 'SLA', conf: 'West', primary: '#002B5C', secondary: '#F9A01B', shape: 'triangle' },
];

/**
 * Team logo colors keyed by generated team id (`team-01` .. `team-30`, in
 * CITIES order). The v11 -> v12 migration uses this so existing saves get the
 * real-life-inspired colors too.
 */
export const LEAGUE_TEAM_COLORS: Record<string, { primary: string; secondary: string }> = {};
/** Team names keyed by generated team id (used by the v12 -> v13 rename migration). */
export const LEAGUE_TEAM_NAMES: Record<string, string> = {};
/** Team abbreviations keyed by generated team id (used by the v16 -> v17 fix migration). */
export const LEAGUE_TEAM_ABBR: Record<string, string> = {};
/** Logo monogram + shape keyed by generated team id (used by the logo migration). */
export const LEAGUE_TEAM_LOGOS: Record<string, { monogram: string; shape: TeamLogoShape }> = {};
CITIES.forEach((cfg, idx) => {
  const id = `team-${String(idx + 1).padStart(2, '0')}`;
  LEAGUE_TEAM_COLORS[id] = {
    primary: cfg.primary,
    secondary: cfg.secondary,
  };
  LEAGUE_TEAM_NAMES[id] = cfg.name.trim();
  LEAGUE_TEAM_ABBR[id] = cfg.abbr;
  LEAGUE_TEAM_LOGOS[id] = { monogram: cfg.monogram, shape: cfg.shape };
});

const clamp = (val: number, min: number, max: number) =>
  Math.max(min, Math.min(max, val));

const randInt = (min: number, max: number) =>
  Math.floor(Math.random() * (max - min + 1)) + min;

const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

export const isFreeAgent = (player: Player): boolean => player.teamId === null;

/**
 * Box-Muller transform returning a sample from a normal (bell-curve) distribution.
 */
export function gaussianRandom(mean: number, stdDev: number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return mean + z * stdDev;
}

export const emptyStats = (): SeasonStats => ({
  gamesPlayed: 0,
  minutes: 0,
  points: 0,
  rebounds: 0,
  assists: 0,
  steals: 0,
  blocks: 0,
  turnovers: 0,
  fgMade: 0,
  fgAttempted: 0,
  threePtMade: 0,
  threePtAttempted: 0,
  ftMade: 0,
  ftAttempted: 0,
});

type SkillKey = keyof Omit<PlayerRatings, 'overall' | 'potential'>;

const POSITION_OFFSETS: Record<Position, Partial<Record<SkillKey, number>>> = {
  PG: {
    passing: 11, ballHandling: 11, perimeterDefense: 4, steals: 5, speed: 8,
    finishing: -3, closeRange: -6, offensiveRebounding: -14, defensiveRebounding: -9,
    interiorDefense: -16, blocks: -14, strength: -8, vertical: 0,
  },
  SG: {
    threePoint: 8, midRange: 6, perimeterDefense: 4, ballHandling: 4, speed: 5,
    offensiveRebounding: -10, defensiveRebounding: -6, interiorDefense: -12, blocks: -10, strength: -4,
  },
  SF: {
    perimeterDefense: 5, interiorDefense: 2, finishing: 3, midRange: 3,
    strength: 3, vertical: 3, hustle: 3,
  },
  PF: {
    closeRange: 6, finishing: 5, offensiveRebounding: 8, defensiveRebounding: 7,
    interiorDefense: 6, blocks: 5, strength: 7, vertical: 5,
    ballHandling: -7, passing: -5, speed: -5,
  },
  C: {
    closeRange: 10, finishing: 8, offensiveRebounding: 13, defensiveRebounding: 14,
    interiorDefense: 13, blocks: 12, strength: 13,
    ballHandling: -14, passing: -7, threePoint: -14, midRange: -7, speed: -11,
  },
};

function positionOffset(position: Position, attr: SkillKey): number {
  return POSITION_OFFSETS[position][attr] ?? 0;
}

const SKILL_KEYS: SkillKey[] = [
  'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow', 'passing',
  'ballHandling', 'offensiveRebounding', 'offenseIQ', 'perimeterDefense',
  'interiorDefense', 'steals', 'blocks', 'defensiveRebounding', 'defenseIQ',
  'speed', 'strength', 'vertical', 'hustle', 'stamina', 'durability',
];

/**
 * Position-aware weights for the overall rating. A guard's overall is built
 * mostly from shooting, handling, passing and perimeter defense; big-man
 * attributes carry small weights, so a guard's weak interior defense hardly
 * lowers his overall (and the reverse for a center).
 */
const OVERALL_WEIGHTS: Record<Position, Record<SkillKey, number>> = {
  PG: {
    finishing: 1.25, closeRange: 0.1, midRange: 1.75, threePoint: 2.5, freeThrow: 1,
    passing: 2, ballHandling: 2.5, offensiveRebounding: 0.05, offenseIQ: 1.5,
    perimeterDefense: 0.5, interiorDefense: 0.05, steals: 0.25, blocks: 0.05,
    defensiveRebounding: 0.05, defenseIQ: 0.25, speed: 1, strength: 0.05,
    vertical: 0.1, hustle: 0.25, stamina: 0.25, durability: 0.25,
  },
  SG: {
    finishing: 1.5, closeRange: 0.5, midRange: 1.75, threePoint: 2.25, freeThrow: 1,
    passing: 1, ballHandling: 1.5, offensiveRebounding: 0.1, offenseIQ: 1.25,
    perimeterDefense: 0.75, interiorDefense: 0.1, steals: 0.5, blocks: 0.1,
    defensiveRebounding: 0.15, defenseIQ: 0.5, speed: 1.25, strength: 0.1,
    vertical: 0.25, hustle: 0.25, stamina: 0.25, durability: 0.25,
  },
  SF: {
    finishing: 1.5, closeRange: 0.75, midRange: 1.25, threePoint: 1.5, freeThrow: 0.75,
    passing: 1.25, ballHandling: 1.25, offensiveRebounding: 0.25, offenseIQ: 1.25,
    perimeterDefense: 1.25, interiorDefense: 0.5, steals: 0.75, blocks: 0.35,
    defensiveRebounding: 0.35, defenseIQ: 0.75, speed: 1, strength: 0.6,
    vertical: 0.6, hustle: 0.5, stamina: 0.25, durability: 0.25,
  },
  PF: {
    finishing: 1.5, closeRange: 1.75, midRange: 0.75, threePoint: 0.75, freeThrow: 0.5,
    passing: 0.5, ballHandling: 0.35, offensiveRebounding: 1.25, offenseIQ: 0.75,
    perimeterDefense: 0.35, interiorDefense: 1.5, steals: 0.35, blocks: 1.25,
    defensiveRebounding: 1.5, defenseIQ: 0.6, speed: 0.35, strength: 1.25,
    vertical: 0.6, hustle: 0.6, stamina: 0.35, durability: 0.35,
  },
  C: {
    finishing: 1.5, closeRange: 2, midRange: 0.4, threePoint: 0.15, freeThrow: 0.4,
    passing: 0.4, ballHandling: 0.15, offensiveRebounding: 1.5, offenseIQ: 0.6,
    perimeterDefense: 0.3, interiorDefense: 2, steals: 0.3, blocks: 1.75,
    defensiveRebounding: 1.75, defenseIQ: 0.6, speed: 0.3, strength: 1.5,
    vertical: 0.9, hustle: 0.7, stamina: 0.35, durability: 0.35,
  },
};

/**
 * Weighted-average shift from the position generation offsets. Subtracting it
 * during league generation keeps the overall scale in line with the old plain
 * average, so the league talent mean does not move with the new weights.
 */
const POSITION_OVERALL_BIAS: Record<Position, number> = (() => {
  const out = {} as Record<Position, number>;
  for (const pos of Object.keys(POSITION_OFFSETS) as Position[]) {
    const weights = OVERALL_WEIGHTS[pos];
    let weighted = 0;
    let total = 0;
    let plain = 0;
    for (const key of SKILL_KEYS) {
      const w = weights[key];
      weighted += w * positionOffset(pos, key);
      total += w;
      plain += positionOffset(pos, key);
    }
    out[pos] = weighted / total - plain / SKILL_KEYS.length;
  }
  return out;
})();

/** Weighted average of the position-weighted skills before calibration. */
function weightedOverallRaw(ratings: PlayerRatings, position: Position): number {
  const weights = OVERALL_WEIGHTS[position];
  let sum = 0;
  let total = 0;
  for (const key of SKILL_KEYS) {
    const w = weights[key];
    sum += ratings[key] * w;
    total += w;
  }
  return sum / total;
}

/**
 * Position-aware overall. The positional generation offsets give each
 * position's weighted average a fixed head start (a point guard gets credit
 * for his passing and handle, a center for his paint skills); subtracting
 * POSITION_OVERALL_BIAS keeps the scale fair at normal talent levels. The
 * adjustment fades out near the top, so a star with 99s in his key skills can
 * reach 99 without needing 99s in attributes that do not fit his role (e.g. a
 * guard's interior defense). A high-end curve above 87 then lets peak stars
 * separate from ordinary starters.
 */
export function overallForRatings(ratings: PlayerRatings, position: Position): number {
  const raw = weightedOverallRaw(ratings, position);
  // At raw 84 the bias applies in full; by raw 99 it has faded to zero so a
  // maxed-out player can actually reach 99 overall.
  const eliteFraction = clamp((raw - 83) / 16, 0, 1);
  const adjusted = raw - POSITION_OVERALL_BIAS[position] * (1 - eliteFraction);
  const curved = adjusted <= 87 ? adjusted : 87 + (adjusted - 87) * 1.48;
  return Math.round(clamp(curved, 40, 99));
}

/**
 * Age adjustment applied to a generated player's prime talent: young players
 * start well below their prime level (they grow into it in later seasons) and
 * older players slip as physical decline sets in. Most high overalls end up in
 * the 26-33 prime and veteran window, with only a few young standouts.
 */
const TALENT_OFFSET_BY_AGE: Record<number, number> = {
  19: -9, 20: -9, 21: -11, 22: -10, 23: -9, 24: -3, 25: -1.5,
  26: -0.5, 27: 0, 28: 0, 29: 0, 30: 0, 31: -1, 32: -5,
  33: -5.5, 34: -5.5, 35: -5, 36: -5.5, 37: -6, 38: -6.5,
};

function ageTalentOffset(age: number): number {
  if (age < 19) return TALENT_OFFSET_BY_AGE[19];
  if (age > 38) return TALENT_OFFSET_BY_AGE[38];
  return TALENT_OFFSET_BY_AGE[age] ?? 0;
}

function buildRatingsForTalent(
  talentBase: number,
  position: Position,
  age: number,
  primeTalent = talentBase
): PlayerRatings {
  const jitter = () => gaussianRandom(0, 4.2);
  const r = (attr: keyof Omit<PlayerRatings, 'overall' | 'potential'>) =>
    Math.round(clamp(talentBase + positionOffset(position, attr) + jitter(), 35, 99));

  const finishing = r('finishing');
  const closeRange = r('closeRange');
  const midRange = r('midRange');
  const threePoint = r('threePoint');
  const freeThrow = r('freeThrow');
  const passing = r('passing');
  const ballHandling = r('ballHandling');
  const offensiveRebounding = r('offensiveRebounding');
  const offenseIQ = r('offenseIQ');

  const perimeterDefense = r('perimeterDefense');
  const interiorDefense = r('interiorDefense');
  const steals = r('steals');
  const blocks = r('blocks');
  const defensiveRebounding = r('defensiveRebounding');
  const defenseIQ = r('defenseIQ');

  const speed = r('speed');
  const strength = r('strength');
  const vertical = r('vertical');
  const hustle = r('hustle');
  const stamina = r('stamina');
  const durability = r('durability');

  const baseRatings: PlayerRatings = {
    overall: 0,
    potential: 0,
    finishing,
    closeRange,
    midRange,
    threePoint,
    freeThrow,
    passing,
    ballHandling,
    offensiveRebounding,
    offenseIQ,
    perimeterDefense,
    interiorDefense,
    steals,
    blocks,
    defensiveRebounding,
    defenseIQ,
    speed,
    strength,
    vertical,
    hustle,
    stamina,
    durability,
  };
  const overall = overallForRatings(baseRatings, position);

  // The development roll is still drawn for every age band in the same order
  // so seeded leagues keep the same random stream. For young players the room
  // is added to the prime level (not the current overall), so starting lower
  // as a teenager does not lower the ceiling.
  const growthRoom = age <= 25 ? randInt(1, 9) : age <= 28 ? randInt(0, 4) : 0;
  const potential =
    age <= 28
      ? Math.round(clamp(Math.max(overall, primeTalent + growthRoom), overall, 99))
      : overall;

  return { ...baseRatings, overall, potential };
}

/**
 * Tiered NBA-style rookie scale:
 * - #1 pick: $12.5M, tapering smoothly through lottery (#14: ~$4.6M)
 * - Late 1st (#15-#30): $4.3M down to $2.5M
 * - 2nd round (#31+): the $1M minimum
 */
export function rookieSalary(pick: number): number {
  if (pick <= 14) {
    const t = (pick - 1) / 13;
    return Math.round((12_500_000 - t * 7_900_000) / 100_000) * 100_000;
  }
  if (pick <= 30) {
    const t = (pick - 15) / 15;
    return Math.round((4_300_000 - t * 1_800_000) / 100_000) * 100_000;
  }
  return MIN_SALARY;
}

export function rookieContractYears(pick: number): number {
  return pick <= 30 ? 4 : 2;
}

/**
 * Draft slot that matches a young player's overall (used for generated rookies):
 * - 90+ OVR: #1-pick money ($12.5M)
 * - 78-89 OVR: lottery picks (pick 14 = $4.6M at 78 up to pick 1)
 * - 73-77 OVR: late first-round scale (pick 15 = $4.3M at 77 down to pick 29 = $2.6M at 73)
 * - 72 and lower: second-round minimum ($1M)
 */
export function rookieScalePickForOverall(overall: number): number {
  if (overall >= 78) return clamp(Math.round(1 + (90 - overall) * 1.08), 1, 14);
  if (overall >= 73) return clamp(Math.round(15 + (77 - overall) * 3.5), 15, 30);
  return 31;
}

/**
 * Contract for a generated player:
 * - Players with under 3 years in the league (rookie-scale years) get a
 *   rookie-scale deal: the draft slot comes from his overall (stars get
 *   #1-pick money, 78-89 get lottery money, 73-77 get late first-round money,
 *   72 and lower get the $1M second-round minimum) and the deal shortens by
 *   each season already played. The salary is the greater of that scale and
 *   half his market ask (which credits young upside), so prospects with high
 *   ceilings are not all parked on minimum deals and fresh rosters stay close
 *   to the salary floor.
 * - Veterans at 72 OVR or lower get the $2.1M veteran minimum.
 * - Veterans from 73 to 85 OVR get the market curve with the usual 0.70-1.30
 *   contract variance ($2.1M at 72 → $12.5M at 78 → ~$21.9M at 85).
 * - Stars (86+ OVR) skip the variance and get close-to-max deals: $38M at 86,
 *   +$1.5M per OVR, the $44M max at 90 and above.
 */
function buildContractForPlayer(
  player: Player,
  unassigned: boolean,
  capScale = 1
): PlayerContract {
  const { overall } = player.ratings;
  const { age } = player;
  const yearsPro = getYearsInLeague(player);
  // Contract variance: real deals were signed in prior seasons, so mid-tier
  // money doesn't track current OVR — aging vets stay overpaid, late bloomers
  // stay cheap. Draw it for every player in range (even when the result is not
  // used) so seeded leagues keep the same random stream as before.
  // Draw the contract variance using the plain (unweighted) skill average so
  // seeded leagues keep the exact random draw pattern of the old formula.
  const plainOverall = Math.round(
    SKILL_KEYS.reduce((sum, key) => sum + player.ratings[key], 0) / SKILL_KEYS.length
  );
  let factor = 1;
  if (plainOverall > 57 && plainOverall < 90) {
    factor = 0.7 + Math.random() * 0.6; // uniform 0.70-1.30, mean ~1.0
    factor *= 1 + (age - 27) * 0.01; // vets drift up (paid for their prime), kids drift down
    factor = clamp(factor, 0.6, 1.45);
  }
  const rolledYears = unassigned ? 0 : overall >= 82 ? randInt(2, 4) : randInt(1, 3);
  const playerOption = !unassigned && plainOverall >= 80 && age >= 26 && Math.random() < 0.35;

  if (yearsPro < VETERAN_MINIMUM_YEARS) {
    const pick = rookieScalePickForOverall(overall);
    const scaleDeal = pick <= 30;
    const yearsRemaining = unassigned
      ? 0
      : clamp((scaleDeal ? rookieContractYears(pick) : 2) - yearsPro, 1, 4);
    // Rookie-scale years: the draft-slot scale sets the floor, and the player
    // earns at least half his market ask (which includes his youth upside).
    // Deterministic (no random draw), so seeded leagues keep the same stream.
    const halfAsk =
      Math.round((0.5 * estimateFreeAgentSalary(player, capScale)) / 100_000) * 100_000;
    const annualSalary = Math.max(rookieSalary(pick), halfAsk);
    // First-round rookie deals carry a team option on the final season.
    return buildContract(
      age,
      annualSalary,
      yearsRemaining,
      false,
      !unassigned && scaleDeal && yearsRemaining >= 2
    );
  }

  // Older and worse players sign veteran-minimum deals; everyone else follows
  // the market curve. Stars all sign close to the max, so their variance is
  // pinned to 1 (the random draw above is still made so seeded leagues keep
  // the same random stream).
  const raw = marketSalaryCurve(overall);
  const effectiveFactor = overall >= TRADE_STAR_OVR ? 1 : factor;
  // Scale everything above the veteran minimum (minimums don't inflate with the
  // cap) and the ceiling proportionally, matching the market curve.
  const annualSalary =
    overall <= 72
      ? MIN_VETERAN_SALARY
      : Math.round(
          clamp(
            1_000_000 + (raw - 1_000_000) * effectiveFactor * capScale,
            MIN_VETERAN_SALARY,
            MAX_SALARY * capScale
          ) / 100_000
        ) * 100_000;
  // Some young rotation players sign team-friendly deals with a team option on
  // the final season (mutually exclusive with a player option). This roll is
  // deterministic so it does not shift the seeded generator's random stream.
  const teamOption =
    !unassigned &&
    !playerOption &&
    rolledYears >= 2 &&
    age <= 30 &&
    overall >= 68 &&
    (overall * 7 + age * 13 + rolledYears * 31) % 4 === 0;

  return buildContract(age, annualSalary, rolledYears, playerOption, teamOption);
}

/** Adjacent positions a player can plausibly slide to. */
const SECONDARY_CANDIDATES: Record<Position, [Position, Position]> = {
  PG: ['SG', 'SF'],
  SG: ['PG', 'SF'],
  SF: ['SG', 'PF'],
  PF: ['SF', 'C'],
  C: ['PF', 'SF'],
};

/** Ratings that make a player plausible at each position. */
const POSITION_FIT_ATTRS: Record<
  Position,
  [keyof Omit<PlayerRatings, 'overall' | 'potential'>, keyof Omit<PlayerRatings, 'overall' | 'potential'>]
> = {
  PG: ['passing', 'ballHandling'],
  SG: ['threePoint', 'midRange'],
  SF: ['perimeterDefense', 'finishing'],
  PF: ['closeRange', 'interiorDefense'],
  C: ['blocks', 'defensiveRebounding'],
};

/**
 * Assigns a secondary position (~75% of players) based on which adjacent
 * position the player's ratings best support. Returns undefined for
 * one-position players.
 */
export function secondaryPositionFor(
  position: Position,
  ratings: PlayerRatings
): Position | undefined {
  if (Math.random() > 0.75) return undefined;
  const [a, b] = SECONDARY_CANDIDATES[position];
  const score = (pos: Position) => {
    const [x, y] = POSITION_FIT_ATTRS[pos];
    return (ratings[x] + ratings[y]) / 2 + gaussianRandom(0, 4);
  };
  const sa = score(a);
  const sb = score(b);
  const best = sa >= sb ? a : b;
  return Math.max(sa, sb) >= 60 ? best : undefined;
}

function heightForPosition(position: Position): number {
  switch (position) {
    case 'PG':
      return Math.round(clamp(gaussianRandom(74.5, 2.0), 70, 79));
    case 'SG':
      return Math.round(clamp(gaussianRandom(77.5, 1.8), 73, 81));
    case 'SF':
      return Math.round(clamp(gaussianRandom(80.0, 1.8), 76, 84));
    case 'PF':
      return Math.round(clamp(gaussianRandom(81.8, 1.8), 78, 86));
    case 'C':
      return Math.round(clamp(gaussianRandom(83.8, 1.8), 80, 88));
  }
}

export function recalculateOverall(ratings: PlayerRatings, position?: Position): number {
  if (position) return overallForRatings(ratings, position);
  const sum = SKILL_KEYS.reduce((total, key) => total + ratings[key], 0);
  return Math.round(clamp(sum / SKILL_KEYS.length, 40, 99));
}

/**
 * Generational prospect (like LeBron James or Victor Wembanyama): a 19-20 year
 * old who enters the league at 87+ overall with a 97-99 ceiling. Used by the
 * draft for roughly one class in ten.
 */
export function createRookiePlayer(
  id: string,
  talentMean = 70,
  usedNames?: Set<string>,
  generational = false
): Player {
  const position = pick(POSITIONS);
  const rawAge = generational ? randInt(19, 20) : randInt(19, 22);
  const talentBase = generational
    ? clamp(gaussianRandom(89, 1.3), 87, 92.5)
    : clamp(gaussianRandom(talentMean, 6.5), 55, 88);
  let genBase = talentBase;
  let ratings = buildRatingsForTalent(genBase, position, rawAge);
  // A generational prospect always enters at 87-94 overall: adjust his
  // generation base until the position-weighted overall lands in that band.
  for (let tries = 0; generational && tries < 8 && (ratings.overall < 87 || ratings.overall > 94); tries += 1) {
    genBase = ratings.overall < 87
      ? Math.min(99, genBase + (87 - ratings.overall) + 1)
      : Math.max(70, genBase - (ratings.overall - 94) - 1);
    ratings = buildRatingsForTalent(genBase, position, rawAge);
  }
  // Keep rookies in line with the retirement criteria (no 21+ player below the
  // minimum rating for his age); a low-rated roll becomes a younger prospect.
  const age = Math.min(rawAge, maxAgeForOverall(ratings.overall));
  // Generational prospects carry a near-maximum ceiling; other rookies keep
  // the usual upside roll.
  ratings.potential = generational
    ? Math.round(clamp(Math.max(ratings.overall + randInt(8, 12), 97), ratings.overall, 99))
    : Math.round(clamp(ratings.overall + randInt(5, 16), ratings.overall, 99));
  const { firstName, lastName } = drawName(usedNames ?? new Set());

  return {
    id,
    teamId: null,
    firstName,
    lastName,
    position,
    secondaryPosition: secondaryPositionFor(position, ratings),
    age,
    yearsPro: 0,
    heightInches: heightForPosition(position),
    jerseyNumber: randInt(0, 99),
    fatigue: 0,
    rotationMinutes: 0,
    ratings,
    contract: {
      annualSalary: 0,
      yearsRemaining: 0,
      playerOption: false,
    },
    seasonStats: emptyStats(),
  };
}

/** Quality band a preferred (user-picked) team is dealt into. */
export type TeamQualityPreference = 'contender' | 'average' | 'rebuilding';

/**
 * Standard deviation of per-team average-OVR targets for generated leagues.
 * Lower values give a more parity-driven league (fewer mismatches).
 */
export const DEFAULT_TEAM_TARGET_SPREAD = 5.2;

/**
 * Minimum overall for an MVP-caliber player (the game's MVP tier: 97+).
 * Every freshly generated league pool is guaranteed at least one.
 */
export const MVP_CALIBER_OVERALL = 97;

/**
 * Raises every skill evenly (clamped 35-99) until the overall reaches the
 * target, then keeps potential at least equal to the new overall. Draws no
 * random numbers, so seeded leagues keep their random stream.
 */
export function raiseRatingsToOverall(
  ratings: PlayerRatings,
  target: number,
  position?: Position
): PlayerRatings {
  const next: PlayerRatings = { ...ratings };
  for (let guard = 0; guard < 25 && next.overall < target; guard++) {
    const shortfall = target - next.overall;
    for (const key of SKILL_KEYS) {
      next[key] = Math.round(clamp(next[key] + shortfall, 35, 99));
    }
    next.overall = recalculateOverall(next, position);
  }
  next.potential = Math.min(99, Math.max(next.potential, next.overall));
  return next;
}

/**
 * Guarantees at least one MVP-caliber (97+ overall) player in the initial pool.
 * Normally the pool already has one; if not, the best prime-age player (24-31,
 * or the best player overall if none) is raised to the threshold so the boost
 * never creates a very young 85+ standout. He then gets the star max contract
 * (built deterministically, so no random draws are added to the generator).
 */
function ensureMvpCaliberPlayer(pool: Player[], capScale = 1): void {
  if (pool.length === 0) return;
  if (pool.some((p) => p.ratings.overall >= MVP_CALIBER_OVERALL)) return;
  const prime = pool.filter((p) => p.age >= 24 && p.age <= 31);
  const candidates = prime.length > 0 ? prime : pool;
  const best = candidates.reduce((a, b) => (b.ratings.overall > a.ratings.overall ? b : a));
  best.ratings = raiseRatingsToOverall(best.ratings, MVP_CALIBER_OVERALL, best.position);
  const rostered = best.teamId !== null;
  best.contract = buildContract(
    best.age,
    Math.round(MAX_SALARY * capScale),
    rostered ? 4 : 0,
    false,
    false
  );
}

/**
 * Every generated team must carry at least the salary floor: bad teams still
 * spend in the real league, and a roster dealt mostly minimum deals can land
 * far enough below the floor ($89M vs $126M seen in diagnostics) that the
 * season-end dead-money rule would punish a team for a roster it never chose.
 * Raises the cheapest contracts first toward each player's market ask, then
 * spreads any remainder across the roster (overpaying to reach the floor is
 * what real deep-lottery teams do). Deterministic — no random draws — and
 * over-36 deals are skipped because their cap hit is fixed by the proration.
 * Only full-size rosters are topped up: smaller fixture rosters keep raw
 * market deals and rely on the season-end dead-money rule like any other
 * below-floor team.
 */
function applyGeneratedSalaryFloor(
  players: Player[],
  teams: Team[],
  capScale: number,
  rosterSize: number
): void {
  if (rosterSize < 13) return;
  const floor = getSalaryFloor(BASE_SALARY_CAP * capScale);
  const maxSalary = MAX_SALARY * capScale;
  for (const team of teams) {
    const roster = players.filter((p) => p.teamId === team.id);
    if (roster.length === 0) continue;
    const payroll = roster.reduce((sum, p) => sum + getContractCapHit(p.contract), 0);
    let deficit = floor - payroll;
    if (deficit <= 0) continue;
    const byCheap = [...roster].sort(
      (a, b) =>
        a.contract.annualSalary - b.contract.annualSalary || a.id.localeCompare(b.id)
    );
    const raise = (p: Player, amount: number) => {
      p.contract = { ...p.contract, annualSalary: p.contract.annualSalary + amount };
      deficit -= amount;
    };
    // Pass 1: cheapest deals up toward their market ask.
    for (const p of byCheap) {
      if (deficit <= 0) break;
      if (p.contract.over36) continue;
      const ask = Math.round(estimateFreeAgentSalary(p, capScale) / 100_000) * 100_000;
      const room = Math.max(0, Math.min(ask, maxSalary) - p.contract.annualSalary);
      const bump = Math.min(room, deficit);
      if (bump > 0) raise(p, bump);
    }
    // Pass 2: still short — spread the rest across the roster.
    if (deficit > 0) {
      const share = Math.ceil(deficit / roster.length / 100_000) * 100_000;
      for (const p of byCheap) {
        if (deficit <= 0) break;
        if (p.contract.over36) continue;
        const room = Math.max(0, maxSalary - p.contract.annualSalary);
        const bump = Math.min(room, share, deficit);
        if (bump > 0) raise(p, bump);
      }
    }
  }
}

export function generateBellCurvePlayers(
  teams: Team[],
  maxPlayersPerTeam = 15,
  freeAgentCount = 50,
  preferredTeam?: { index: number; quality: TeamQualityPreference },
  capScale = 1,
  teamTargetSpread = DEFAULT_TEAM_TARGET_SPREAD
): Player[] {
  const contractedTotal = teams.length * maxPlayersPerTeam;
  const totalPlayers = contractedTotal + freeAgentCount;

  // Generate the whole pool from a single distribution, then deal the best
  // players to rosters — only the weakest end up as free agents.
  const usedNames = new Set<string>();
  const pool: Player[] = [];
  for (let i = 0; i < totalPlayers; i++) {
    const position = POSITIONS[i % POSITIONS.length];
    const rawAge = Math.round(clamp(gaussianRandom(26.5, 3.8), 19, 38));
    // Talent is drawn as the player's prime level (mean 74 keeps the league
    // average steady once the age shifts are applied), then adjusted by age:
    // young players start below their prime, veterans near their prime slip a
    // little, so most high overalls sit in the 26-33 window.
    // Late-30s veterans are a small cohort of former high-level players: a
    // modest talent boost keeps a few of them above the age minimums instead
    // of having every 35+ roll turned into a younger player.
    const veteranBoost =
      rawAge >= 38 ? 5.5 : rawAge === 37 ? 5 : rawAge === 36 ? 4.5 : rawAge === 35 ? 4 : 0;
    const primeTalent = clamp(gaussianRandom(74, 7.5) + veteranBoost, 48, 95);
    const talentBase = primeTalent + ageTalentOffset(rawAge);
    const ratings = buildRatingsForTalent(talentBase, position, rawAge, primeTalent);
    // A player must meet the league's retirement criteria for his age, so a
    // low-rated player cannot be old (no 30-year-old 63 OVR). Old low-rated
    // rolls become younger players instead.
    const id = `p-${String(i + 1).padStart(3, '0')}`;
    // Keep the random stream identical to the old overall formula: only the
    // plain-average clamp consumed a roll, so draw it under that same test.
    const plainOverall = Math.round(
      SKILL_KEYS.reduce((s, k) => s + ratings[k], 0) / SKILL_KEYS.length
    );
    const plainClamped = Math.min(rawAge, maxAgeForOverall(plainOverall)) !== rawAge;
    const age = Math.min(rawAge, maxAgeForOverall(ratings.overall));
    if (age !== rawAge || plainClamped) {
      const growthRoom = plainClamped
        ? age <= 25 ? randInt(1, 9) : age <= 28 ? randInt(0, 4) : 0
        : age <= 25 ? 4 : age <= 28 ? 2 : 0;
      if (age !== rawAge) {
        ratings.potential = Math.round(clamp(ratings.overall + growthRoom, ratings.overall, 99));
      }
    }
    const { firstName, lastName } = drawName(usedNames);

    pool.push({
      id,
      teamId: null,
      firstName,
      lastName,
      position,
      secondaryPosition: secondaryPositionFor(position, ratings),
      age,
      // Rookies enter at 20-22; yearsPro follows from age. Deterministic (no
      // random draw) so seeded leagues keep their random stream.
      yearsPro: Math.max(0, age - (20 + (i % 3))),
      heightInches: heightForPosition(position),
      jerseyNumber: 0, // assigned below
      fatigue: 0,
      rotationMinutes: 0,
      ratings,
      contract: { annualSalary: 0, yearsRemaining: 0, playerOption: false }, // assigned below
      seasonStats: emptyStats(),
    });
  }

  pool.sort((a, b) => b.ratings.overall - a.ratings.overall);

  // Deal players to teams in OVR order, preferring squads that are thin at the
  // player's position, have fewer rostered players, and carry less talent —
  // keeps every roster position-balanced and star distribution even.
  const rosters: Player[][] = teams.map(() => []);
  const posCounts: Map<Position, number>[] = teams.map(() => new Map());
  const rosterOvr = teams.map(() => 0);

  // Random deal order so score ties don't always favor the first city in
  // the list (previously team-01 won every tie and stacked the best players)
  const dealOrder = teams.map((_, i) => i);
  for (let i = dealOrder.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [dealOrder[i], dealOrder[j]] = [dealOrder[j], dealOrder[i]];
  }

  // Per-team talent targets: a few obvious contenders, a few cellar-dwellers,
  // most teams in between. The deal converges each roster toward its target
  // average OVR instead of forcing perfect parity — early-season standings
  // and trade-scout modes reflect real roster inequality.
  const teamTargetOvr = teams.map((_, i) => {
    // A preferred team draws from a tighter band matching the chosen quality;
    // everyone else keeps the wide random spread.
    if (preferredTeam && i === preferredTeam.index) {
      if (preferredTeam.quality === 'contender') {
        return clamp(gaussianRandom(84, 1.6), 80, 88);
      }
      if (preferredTeam.quality === 'rebuilding') {
        return clamp(gaussianRandom(66, 2.2), 60, 71);
      }
      return clamp(gaussianRandom(75.5, 1.5), 72, 80);
    }
    return clamp(gaussianRandom(74.5, teamTargetSpread), 62, 87);
  });

  for (const p of pool) {
    let bestIdx = -1;
    let bestScore = Infinity;
    for (const t of dealOrder) {
      const roster = rosters[t];
      if (roster.length >= maxPlayersPerTeam) continue;
      const posN = posCounts[t].get(p.position) ?? 0;
      const avgOvr = roster.length ? rosterOvr[t] / roster.length : 0;
      // Target term must outweigh the roster.length*20 parity step, or every
      // roster just reconverges to the same mean OVR.
      const score =
        posN * 1000 +
        roster.length * 20 +
        (avgOvr - teamTargetOvr[t]) * 5;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = t;
      }
    }
    if (bestIdx === -1) break; // every roster is full — rest stay free agents

    rosters[bestIdx].push(p);
    posCounts[bestIdx].set(p.position, (posCounts[bestIdx].get(p.position) ?? 0) + 1);
    rosterOvr[bestIdx] += p.ratings.overall;
    p.teamId = teams[bestIdx].id;
  }

  // Per-team finishing touches: position-balanced starting five, rotation
  // minutes by quality tier, unique-ish jersey numbers, real contracts.
  rosters.forEach((roster, t) => {
    const starters: Player[] = [];
    const starterIds = new Set<string>();
    for (const pos of POSITIONS) {
      const best = roster
        .filter((p) => p.position === pos && !starterIds.has(p.id))
        .sort((a, b) => b.ratings.overall - a.ratings.overall)[0];
      if (best) {
        starters.push(best);
        starterIds.add(best.id);
      }
    }
    const bench = roster
      .filter((p) => !starterIds.has(p.id))
      .sort((a, b) => b.ratings.overall - a.ratings.overall);
    while (starters.length < 5 && bench.length > 0) {
      const fill = bench.shift();
      if (fill) {
        starters.push(fill);
        starterIds.add(fill.id);
      }
    }
    starters.sort((a, b) => b.ratings.overall - a.ratings.overall);

    const ordered = [...starters, ...bench];
    ordered.forEach((p, idx) => {
      p.rotationMinutes =
        idx < 5 ? randInt(28, 36) : idx < 10 ? randInt(12, 22) : randInt(0, 10);
      p.jerseyNumber = ((idx * 7 + t * 13) % 99) + 1;
      p.contract = buildContractForPlayer(p, false, capScale);
    });
    teams[t].startingLineupIds = starters.map((p) => p.id);
  });

  // True free agents: no team, no minutes, minimal contract
  for (const p of pool) {
    if (p.teamId === null) {
      p.rotationMinutes = 0;
      p.jerseyNumber = randInt(0, 99);
      p.contract = buildContractForPlayer(p, true, capScale);
    }
  }

  // Guarantee an MVP-caliber player after rosters and contracts are set, so
  // the seeded deal order and every other player stay exactly as generated.
  ensureMvpCaliberPlayer(pool, capScale);

  // No generated roster starts below the salary floor (deterministic salary
  // top-up; runs after every contract is final).
  applyGeneratedSalaryFloor(pool, teams, capScale, maxPlayersPerTeam);

  return pool;
}

/** Deterministic 30-team shell — no players. Cheap to build upfront so the
 * onboarding picker can render before the expensive player deal runs. */
export function generateLeagueTeams(teamCount = 30): Team[] {
  const count = clamp(teamCount, 2, CITIES.length);
  return CITIES.slice(0, count).map((cfg, idx) => ({
    id: `team-${String(idx + 1).padStart(2, '0')}`,
    // Human ownership is tracked via LeagueSnapshot.userTeamId (single-player) or
    // assigned when a real user claims a team (multiplayer). Never hardcode it here.
    ownerUserId: null,
    city: cfg.city.trim(),
    name: cfg.name.trim(),
    abbreviation: cfg.abbr,
    conference: cfg.conf,
    wins: 0,
    losses: 0,
    // CPU coaching identity is set after rosters exist (see below)
    logo: {
      primaryColor: cfg.primary,
      secondaryColor: cfg.secondary,
      shape: cfg.shape,
      monogram: cfg.monogram,
    },
    startingLineupIds: [],
  }));
}

/** The expensive half of league generation: deal players into rosters and
 * derive CPU coaching strategies. Mutates `teams` (sets strategy). */
export function dealLeaguePlayers(
  teams: Team[],
  maxPlayersPerTeam = 15,
  freeAgentCount = 50,
  options?: {
    preferredTeamIndex?: number;
    teamQuality?: TeamQualityPreference;
    capScale?: number;
    teamTargetSpread?: number;
  }
): Player[] {
  const players = generateBellCurvePlayers(
    teams,
    maxPlayersPerTeam,
    freeAgentCount,
    options?.preferredTeamIndex !== undefined && options?.teamQuality
      ? { index: options.preferredTeamIndex, quality: options.teamQuality }
      : undefined,
    options?.capScale ?? 1,
    options?.teamTargetSpread ?? DEFAULT_TEAM_TARGET_SPREAD
  );

  // CPU coaching identities: most teams run a roster-fit scheme, but ~1/3
  // experiment into a random playstyle — produces all the named NBA-style
  // identities across the league (with dial jitter so presets aren't clones).
  const OFF_STYLES: OffStyle[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
  const DEF_STYLES: DefensiveSchemeStyle[] = ['switch', 'drop', 'blitz', 'zone'];
  for (const team of teams) {
    const roster = players.filter((p) => p.teamId === team.id);
    const fit = suggestedStrategy(profileForRoster(roster));
    const off =
      Math.random() < 0.35 ? OFF_STYLES[randInt(0, OFF_STYLES.length - 1)] : offStyleOf(fit);
    const def =
      Math.random() < 0.35
        ? DEF_STYLES[randInt(0, DEF_STYLES.length - 1)]
        : fit.defStyle ?? 'drop';
    const s = strategyForStyles(off, def);
    team.strategy = {
      pace: clamp(s.pace + randInt(-10, 10), 20, 80),
      threePointRate: clamp(s.threePointRate + randInt(-10, 10), 20, 80),
      defensiveScheme: clamp(s.defensiveScheme + randInt(-10, 10), 20, 80),
      // Keep the explicit identity: Motion and Heliocentric share the same dial
      // presets, so the legacy dial-only fallback would always read Heliocentric as Motion.
      offStyle: off,
      defStyle: def,
    };
  }

  return players;
}

export function generateBellCurveLeague(
  teamCount = 30,
  maxPlayersPerTeam = 15,
  freeAgentCount = 50,
  options?: {
    preferredTeamIndex?: number;
    teamQuality?: TeamQualityPreference;
    capScale?: number;
    teamTargetSpread?: number;
  }
): {
  teams: Team[];
  players: Player[];
} {
  const teams = generateLeagueTeams(teamCount);
  const players = dealLeaguePlayers(teams, maxPlayersPerTeam, freeAgentCount, options);
  return { teams, players };
}
