import { Player, PlayerContract, PlayerRatings, Position, SeasonStats, Team, DefensiveSchemeStyle } from './types';
import { offStyleOf, OffStyle, profileForRoster, strategyForStyles, suggestedStrategy } from './teamStyle';
import { buildContract, maxAgeForOverall } from './gmActions';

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
  'Drummond', 'Dudley', 'Duncan', 'Dunbar', 'Duncan', 'Durant', 'Duval', 'Dwyer', 'Eagles', 'Easton',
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
  'Jimenez', 'Johnson', 'Johnston', 'Jones', 'Jordan', 'Joseph', 'Joyce', 'Judge', 'Kane', 'Kane',
  'Kavanagh', 'Keller', 'Kemp', 'Kendrick', 'Kennedy', 'Kerr', 'Keys', 'Kidd', 'Kidd', 'Kilmer',
  'King', 'Kinney', 'Kirk', 'Kirkland', 'Kissel', 'Knight', 'Kobe', 'Koch', 'Kruger', 'Kucharski',
  'LaBella', 'Lambert', 'Lane', 'Lang', 'Langford', 'Larkin', 'Larson', 'Lawrence', 'Lawson', 'Leach',
  'Lee', 'Leonard', 'Lester', 'Lewis', 'Lindberg', 'Lindsey', 'Little', 'Livingston', 'Lloyd', 'Logan',
  'Long', 'Lopez', 'Love', 'Lowery', 'Lucas', 'Lynch', 'Mabee', 'MacDonald', 'Mack', 'Madison',
  'Mahoney', 'Major', 'Malone', 'Mann', 'Manning', 'Marquez', 'Marsh', 'Marshall', 'Martin', 'Martinez',
  'Maslin', 'Massie', 'Mathis', 'Matthews', 'Maxwell', 'May', 'McAllister', 'McBride', 'McCall', 'McCarthy',
  'McClain', 'McConnell', 'McCoy', 'McDermott', 'McDonald', 'McGee', 'McGrath', 'McKay', 'McKinney', 'McLean',
  'McLeod', 'McMahon', 'McNeil', 'Meadows', 'Means', 'Medina', 'Meeks', 'Mejia', 'Melton', 'Mendoza',
  'Mercer', 'Merritt', 'Meyer', 'Miles', 'Mills', 'Molina', 'Monroe', 'Montgomery', 'Moore', 'Mora',
  'Moreland', 'Morrison', 'Morrissey', 'Moses', 'Mosley', 'Moss', 'Muller', 'Munoz', 'Murphy', 'Murray',
  'Musselman', 'Nabors', 'Nakamura', 'Napier', 'Nash', 'Navarro', 'Neal', 'Neely', 'Nelson', 'Newman',
  'Newton', 'Nguyen', 'Nichols', 'Nightingale', 'Niles', 'Noble', 'Nolan', 'Norris', 'North', 'Nunn',
  'Obi', 'Obrien', 'Odell', 'Ogden', 'O\'Brien', 'Okafor', 'Okafor', 'Olson', 'Olsen', 'Omar',
  'Oneal', 'Opala', 'Ortega', 'Osborne', 'Osborne', 'Osei', 'Owen', 'Pace', 'Packer', 'Page',
  'Palmer', 'Parker', 'Parsons', 'Patterson', 'Patton', 'Pauley', 'Payne', 'Pearson', 'Peebles', 'Pena',
  'Pennington', 'Perkins', 'Perrin', 'Perry', 'Person', 'Peterson', 'Phelps', 'Pickett', 'Pierce', 'Pike',
  'Pinckney', 'Pinto', 'Pittman', 'Plummer', 'Poole', 'Porter', 'Posey', 'Potter', 'Powell', 'Pratt',
  'Preston', 'Prince', 'Prior', 'Pruitt', 'Puckett', 'Pulley', 'Quintero', 'Ramirez', 'Randolph', 'Ransom',
  'Ratliff', 'Ray', 'Raymond', 'Redmond', 'Reed', 'Reeves', 'Reid', 'Rhodes', 'Rice', 'Richards',
  'Richardson', 'Riddle', 'Riggins', 'Riley', 'Rios', 'Ripley', 'Rivera', 'Robbins', 'Roberson', 'Roberts',
  'Robertson', 'Robinson', 'Rogers', 'Rojas', 'Rollins', 'Romano', 'Rooker', 'Rooney', 'Rosario', 'Rosen',
  'Ross', 'Roth', 'Rowe', 'Rowland', 'Royce', 'Ruiz', 'Runyon', 'Russell', 'Ryan', 'Sampson',
  'Sanchez', 'Sanders', 'Sanford', 'Santana', 'Santiago', 'Santiago', 'Sarmiento', 'Savage', 'Sawyer', 'Schmidt',
  'Schneider', 'Scott', 'Scruggs', 'Seabrook', 'Sears', 'Sellers', 'Settles', 'Shade', 'Shannon', 'Sharp',
  'Shaw', 'Shea', 'Sheffield', 'Shepard', 'Shephard', 'Sheridan', 'Sherman', 'Shields', 'Short', 'Shuler',
  'Sikes', 'Silva', 'Simmons', 'Simpson', 'Singleton', 'Slater', 'Slayton', 'Smart', 'Smith', 'Snipes',
  'Snow', 'Snyder', 'Solis', 'Solis', 'Soto', 'South', 'Spencer', 'St. John', 'Stallworth', 'Stanley',
  'Stanton', 'Starks', 'Starr', 'Steele', 'Stephens', 'Stevens', 'Stewart', 'Stone', 'Stout', 'Strickland',
  'Strong', 'Stuart', 'Styles', 'Suggs', 'Sumner', 'Sutton', 'Sweeney', 'Swift', 'Sykes', 'Talley',
  'Tanner', 'Tapley', 'Taylor', 'Temple', 'Tennant', 'Terrell', 'Thompson', 'Thorne', 'Thorpe', 'Tiller',
  'Todd', 'Townsend', 'Travis', 'Trevino', 'Trice', 'Triplett', 'Trujillo', 'Trull', 'Tucker', 'Turpin',
  'Tyler', 'Tyson', 'Underwood', 'Valdez', 'Valentine', 'Valentine', 'Valerio', 'Vance', 'VanDyke', 'Vega',
  'Venable', 'Ventura', 'Verdugo', 'Vickers', 'Vincent', 'Volpe', 'Wade', 'Wagner', 'Wainwright', 'Wakefield',
  'Walker', 'Wallace', 'Walls', 'Walters', 'Walton', 'Warfield', 'Warner', 'Warren', 'Washington', 'Watkins',
  'Watson', 'Watts', 'Wayne', 'Webb', 'Webster', 'Weeks', 'Weiss', 'Welch', 'Wells', 'West',
  'Westbrook', 'Wheeler', 'Whitaker', 'White', 'Whitfield', 'Whitley', 'Whittaker', 'Wiggins', 'Wilcox', 'Wiley',
  'Wilkerson', 'Will', 'Williams', 'Willis', 'Wilson', 'Winters', 'Wirth', 'Wise', 'Witherspoon', 'Wolf',
  'Wolfe', 'Womack', 'Wood', 'Woodard', 'Woodson', 'Woods', 'Wright', 'Wyatt', 'Yates', 'Young',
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
  abbr: string;
  conf: 'East' | 'West';
  primary: string;
  secondary: string;
  shape: 'shield' | 'circle' | 'diamond';
}[] = [
  { city: 'Dallas', name: 'Dynamos', abbr: 'DAL', conf: 'West', primary: '#0F4C81', secondary: '#F59E0B', shape: 'shield' },
  { city: 'Chicago', name: 'Cobras', abbr: 'CHI', conf: 'East', primary: '#111827', secondary: '#10B981', shape: 'diamond' },
  { city: 'Denver', name: 'Summit', abbr: 'DEN', conf: 'West', primary: '#065F46', secondary: '#34D399', shape: 'circle' },
  { city: 'Boston', name: 'Forge', abbr: 'BOS', conf: 'East', primary: '#7C2D12', secondary: '#FBBF24', shape: 'shield' },
  { city: 'San Francisco', name: 'Peaks', abbr: 'SFA', conf: 'West', primary: '#1E3A8A', secondary: '#93C5FD', shape: 'diamond' },
  { city: 'Houston', name: 'Canyon', abbr: 'HOU', conf: 'West', primary: '#991B1B', secondary: '#FDE68A', shape: 'shield' },
  { city: 'Toronto', name: 'Towers', abbr: 'TOR', conf: 'East', primary: '#4C1D95', secondary: '#FACC15', shape: 'circle' },
  { city: 'Phoenix', name: 'Gulls', abbr: 'PHX', conf: 'West', primary: '#0369A1', secondary: '#E0F2FE', shape: 'diamond' },
  { city: 'Los Angeles', name: 'Miners', abbr: 'LAM', conf: 'West', primary: '#92400E', secondary: '#FCD34D', shape: 'shield' },
  { city: 'Memphis', name: 'Solstice', abbr: 'MEM', conf: 'West', primary: '#B45309', secondary: '#FEF08A', shape: 'circle' },
  { city: 'Philadelphia', name: 'Sentinels', abbr: 'PHI', conf: 'East', primary: '#1F2937', secondary: '#60A5FA', shape: 'shield' },
  { city: 'Minneapolis', name: 'Frost', abbr: 'MIN', conf: 'West', primary: '#0F766E', secondary: '#5EEAD4', shape: 'diamond' },
  { city: 'Miami', name: 'Stags', abbr: 'MIA', conf: 'East', primary: '#3F6212', secondary: '#BEF264', shape: 'shield' },
  { city: 'Milwaukee', name: 'Monarchs', abbr: 'MIL', conf: 'East', primary: '#581C87', secondary: '#E9D5FF', shape: 'circle' },
  { city: 'New Orleans', name: 'Crescent', abbr: 'NOL', conf: 'West', primary: '#14532D', secondary: '#86EFAC', shape: 'diamond' },
  { city: 'Charlotte', name: 'Surge', abbr: 'CHA', conf: 'East', primary: '#1D4ED8', secondary: '#38BDF8', shape: 'circle' },
  { city: 'Cleveland', name: 'Keepers', abbr: 'CLE', conf: 'East', primary: '#374151', secondary: '#F97316', shape: 'shield' },
  { city: 'Oklahoma City', name: 'Bison', abbr: 'OKC', conf: 'West', primary: '#7F1D1D', secondary: '#FCA5A5', shape: 'diamond' },
  { city: 'Detroit', name: 'Foundry', abbr: 'DET', conf: 'East', primary: '#172554', secondary: '#EF4444', shape: 'shield' },
  { city: 'Inglewood', name: 'Voyagers', abbr: 'ING', conf: 'West', primary: '#312E81', secondary: '#FBBF24', shape: 'circle' },
  { city: 'Portland', name: 'Pioneers', abbr: 'POR', conf: 'West', primary: '#78350F', secondary: '#A7F3D0', shape: 'diamond' },
  { city: 'Brooklyn', name: 'Foxes', abbr: 'BKN', conf: 'East', primary: '#9A3412', secondary: '#FED7AA', shape: 'circle' },
  { city: 'Sacramento', name: 'Skyline', abbr: 'SAC', conf: 'West', primary: '#881337', secondary: '#FDA4AF', shape: 'shield' },
  { city: 'Orlando', name: 'Orbit', abbr: 'ORL', conf: 'East', primary: '#27272A', secondary: '#F43F5E', shape: 'diamond' },
  { city: 'Washington', name: 'Brigade', abbr: 'WAS', conf: 'East', primary: '#0C4A6E', secondary: '#FDE047', shape: 'shield' },
  { city: 'New York', name: 'Corsairs', abbr: 'NYK', conf: 'East', primary: '#134E4A', secondary: '#2DD4BF', shape: 'circle' },
  { city: 'San Antonio', name: 'Centurions', abbr: 'SAS', conf: 'West', primary: '#451A03', secondary: '#F59E0B', shape: 'shield' },
  { city: 'Indianapolis', name: 'Founders', abbr: 'IND', conf: 'East', primary: '#1E40AF', secondary: '#67E8F9', shape: 'diamond' },
  { city: 'Atlanta', name: 'Talons', abbr: 'ATL', conf: 'East', primary: '#18181B', secondary: '#EAB308', shape: 'shield' },
  { city: 'Salt Lake City', name: 'Alpine', abbr: 'SLC', conf: 'West', primary: '#701A75', secondary: '#F0ABFC', shape: 'circle' },
];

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

function positionOffset(
  position: Position,
  attr: keyof Omit<PlayerRatings, 'overall' | 'potential'>
): number {
  const table: Record<
    Position,
    Partial<Record<keyof Omit<PlayerRatings, 'overall' | 'potential'>, number>>
  > = {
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
  return table[position][attr] ?? 0;
}

function buildRatingsForTalent(talentBase: number, position: Position, age: number): PlayerRatings {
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

  const overall = Math.round(
    clamp(
      (finishing +
        closeRange +
        midRange +
        threePoint +
        freeThrow +
        passing +
        ballHandling +
        offensiveRebounding +
        offenseIQ +
        perimeterDefense +
        interiorDefense +
        steals +
        blocks +
        defensiveRebounding +
        defenseIQ +
        speed +
        strength +
        vertical +
        hustle +
        stamina +
        durability) /
        21,
      40,
      99
    )
  );

  const growthRoom = age <= 25 ? randInt(1, 9) : age <= 28 ? randInt(0, 4) : 0;
  const potential = Math.round(clamp(overall + growthRoom, overall, 99));

  return {
    overall,
    potential,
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
}

const MID_PREMIUM = 1.3;
const TOP_PREMIUM = 1.3;

function buildContractForOverall(
  overall: number,
  age: number,
  unassigned: boolean,
  capScale = 1
): PlayerContract {
  // Anchored piecewise curve: $1M minimum at the bottom, market-consistent
  // mid-tier, concave top so star-heavy contender rosters don't explode payroll.
  let raw: number;
  if (overall <= 66) {
    // Bottom ramp: $1M at <=54 OVR rising to ~$2.5M at 66
    raw = 1_000_000 + Math.max(0, Math.min(1, (overall - 54) / 12)) * 1_500_000;
  } else if (overall <= 78) {
    const t = (overall - 66) / 12;
    raw = 3_500_000 + t * t * MID_PREMIUM * 9_500_000; // 66→$3.5M, 78→$12M+p
  } else {
    const t = Math.min(1, (overall - 78) / 17);
    raw = 12_000_000 + t * t * TOP_PREMIUM * 28_000_000; // 78→$12M, 95→$40M+p
  }
  // Contract variance: real deals were signed in prior seasons, so mid-tier
  // money doesn't track current OVR — aging vets stay overpaid, late bloomers
  // stay cheap. Extremes stay pinned: stars max out, scrubs hit $1M.
  let factor = 1;
  if (overall > 57 && overall < 90) {
    factor = 0.7 + Math.random() * 0.6; // uniform 0.70-1.30, mean ~1.0
    factor *= 1 + (age - 27) * 0.01; // vets drift up (paid for their prime), kids drift down
    factor = clamp(factor, 0.6, 1.45);
  }
  // Scale everything above the absolute $1M floor (minimums don't inflate
  // with the cap) and the ceiling proportionally, matching the market curve.
  const annualSalary = Math.round(
    clamp(
      1_000_000 + (raw - 1_000_000) * factor * capScale,
      1_000_000,
      44_000_000 * capScale
    ) / 100_000
  ) * 100_000;
  const yearsRemaining = unassigned ? 0 : overall >= 82 ? randInt(2, 4) : randInt(1, 3);
  const playerOption = !unassigned && overall >= 80 && age >= 26 && Math.random() < 0.35;
  // Some young rotation players sign team-friendly deals with a team option on
  // the final season (mutually exclusive with a player option). This roll is
  // deterministic so it does not shift the seeded generator's random stream.
  const teamOption =
    !unassigned &&
    !playerOption &&
    yearsRemaining >= 2 &&
    age <= 30 &&
    overall >= 68 &&
    (overall * 7 + age * 13 + yearsRemaining * 31) % 4 === 0;

  return buildContract(age, annualSalary, yearsRemaining, playerOption, teamOption);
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

export function recalculateOverall(ratings: PlayerRatings): number {
  const sum =
    ratings.finishing +
    ratings.closeRange +
    ratings.midRange +
    ratings.threePoint +
    ratings.freeThrow +
    ratings.passing +
    ratings.ballHandling +
    ratings.offensiveRebounding +
    ratings.offenseIQ +
    ratings.perimeterDefense +
    ratings.interiorDefense +
    ratings.steals +
    ratings.blocks +
    ratings.defensiveRebounding +
    ratings.defenseIQ +
    ratings.speed +
    ratings.strength +
    ratings.vertical +
    ratings.hustle +
    ratings.stamina +
    ratings.durability;
  return Math.round(clamp(sum / 21, 40, 99));
}

export function createRookiePlayer(id: string, talentMean = 70, usedNames?: Set<string>): Player {
  const position = pick(POSITIONS);
  const rawAge = randInt(19, 22);
  const talentBase = clamp(gaussianRandom(talentMean, 6.5), 55, 88);
  const ratings = buildRatingsForTalent(talentBase, position, rawAge);
  // Keep rookies in line with the retirement criteria (no 21+ player below the
  // minimum rating for his age); a low-rated roll becomes a younger prospect.
  const age = Math.min(rawAge, maxAgeForOverall(ratings.overall));
  // Rookies have higher ceiling potential
  ratings.potential = Math.round(clamp(ratings.overall + randInt(5, 16), ratings.overall, 99));
  const { firstName, lastName } = drawName(usedNames ?? new Set());

  return {
    id,
    teamId: null,
    firstName,
    lastName,
    position,
    secondaryPosition: secondaryPositionFor(position, ratings),
    age,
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
    const talentBase = clamp(gaussianRandom(72, 7.5), 48, 95);
    const ratings = buildRatingsForTalent(talentBase, position, rawAge);
    // A player must meet the league's retirement criteria for his age, so a
    // low-rated player cannot be old (no 30-year-old 63 OVR). Old low-rated
    // rolls become younger players instead.
    const id = `p-${String(i + 1).padStart(3, '0')}`;
    const age = Math.min(rawAge, maxAgeForOverall(ratings.overall));
    if (age !== rawAge) {
      const growthRoom = age <= 25 ? randInt(1, 9) : age <= 28 ? randInt(0, 4) : 0;
      ratings.potential = Math.round(clamp(ratings.overall + growthRoom, ratings.overall, 99));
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
      p.contract = buildContractForOverall(p.ratings.overall, p.age, false, capScale);
    });
    teams[t].startingLineupIds = starters.map((p) => p.id);
  });

  // True free agents: no team, no minutes, minimal contract
  for (const p of pool) {
    if (p.teamId === null) {
      p.rotationMinutes = 0;
      p.jerseyNumber = randInt(0, 99);
      p.contract = buildContractForOverall(p.ratings.overall, p.age, true, capScale);
    }
  }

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
      monogram: cfg.abbr,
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
