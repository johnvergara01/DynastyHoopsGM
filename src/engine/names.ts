/**
 * League name pools with heritage hints.
 *
 * Every surname has a heritage field: either one heritage group, or seeded
 * weights for surnames common across groups (for example Brown or Jackson).
 * Portraits read these weights, so the same surname can render with different
 * looks from player to player while the same player stays deterministic.
 */
export type Heritage =
  | 'eastAsian'
  | 'southAsian'
  | 'middleEastern'
  | 'black'
  | 'hispanic'
  | 'white';

export type HeritageWeights = Partial<Record<Heritage, number>>;

export interface SurnameEntry {
  name: string;
  heritage: HeritageWeights;
}

/** Order used for tie-breaks and fallback picks. */
export const HERITAGE_ORDER: readonly Heritage[] = [
  'white',
  'black',
  'hispanic',
  'eastAsian',
  'southAsian',
  'middleEastern',
];

/** Used for surnames that are not in the pool (for example custom names). */
export const FALLBACK_HERITAGE_WEIGHTS: HeritageWeights = {
  white: 0.45,
  black: 0.3,
  hispanic: 0.13,
  eastAsian: 0.05,
  southAsian: 0.04,
  middleEastern: 0.03,
};

export const FIRST_NAMES = [
  'Marcus', 'Devon', 'Julian', 'Tariq', 'Nikola', 'Isaiah', 'Caleb', 'Malik', 'Lukas',
  'Darius', 'Jalen', 'Andre', 'Kobe', 'Mateo', 'Rami', 'Soren', 'Trevon', 'Dante',
  'Kieran', 'Gavin', 'Zion', 'Eli', 'Miles', 'Coby', 'Cam', 'Jaden', 'Tyrese',
  'Cole', 'Evan', 'Lamar', 'Noah', 'Owen', 'Grant', 'Cedric', 'Benoit', 'Tomas',
  'Kenji', 'Declan', 'Rory', 'Hector', 'Amari', 'Deandre', 'Jabari', 'Keegan', 'Moussa',
  'Yves', 'Felix', 'Osman', 'Rayan', 'Zayd', 'Anthony', 'Bam', 'Brandin', 'CJ',
  'Chet', 'Derrick', 'Domantas', 'Dray', 'Dylan', 'Fred', 'Gabe', 'Giannis', 'Ja',
  'Jarrett', 'Jaylen', 'Jock', 'Jonas', 'Josh', 'Keldon', 'Klay', 'Kyrie', 'Lauri',
  'LeBron', 'Luka', 'Mikal', 'Monte', 'Myles', 'Pascal', 'Peyton', 'RJ', 'Rudy',
  'Santi', 'Scottie', 'Stephon', 'Tay', 'Trae', 'Tyler', 'Victor', 'Wendell', 'Xavier',
  'Yanis', 'Zach', 'Aaron', 'Adrian', 'Alex', 'Alperen', 'Anfernee', 'Austin', 'Bennedict',
  'Bo', 'Brandon', 'Brook', 'Cade', 'Caris', 'Chimezie', 'Collin', 'Conley', 'Day\'Ron',
  'Deni', 'Devin', 'Dom', 'Drake', 'Eric', 'Franz', 'Gary', 'Grayson', 'Herbert',
  'Immanuel', 'Jaren', 'Kwame', 'Chidi', 'Kofi', 'Seun', 'Tobi', 'Zuberi', 'Jamal',
  'Terrell', 'Darnell', 'Keon', 'Rashad', 'Deion', 'Tyrell', 'Marquis', 'Antwan', 'Dontae',
  'Javon', 'Kendrick', 'Malachi', 'Omari', 'Ibrahim', 'Musa', 'Kwesi', 'Thabo', 'Sipho',
  'Ade', 'Santiago', 'Diego', 'Javier', 'Carlos', 'Luis', 'Miguel', 'Rafael', 'Emilio',
  'Andres', 'Fernando', 'Marco', 'Esteban', 'Cristian', 'Alejandro', 'Joaquin', 'Rodrigo', 'Ignacio',
  'Ren', 'Haruto', 'Yuki', 'Jin', 'Minho', 'Jihoon', 'Wei', 'Jun', 'Hiro',
  'Takeshi', 'Arjun', 'Rohan', 'Vikram', 'Dev', 'Aarav', 'Ishaan', 'Rahul', 'Sanjay',
  'Amit', 'Ravi', 'Kiran', 'Nikhil', 'Aditya', 'Omar', 'Yusuf', 'Karim', 'Hassan',
  'Amir', 'Faisal', 'Nabil', 'Samir', 'Khalid', 'Idris', 'Emre', 'Cem', 'Mehmet',
  'Ali', 'Matthias', 'Henrik', 'Anders', 'Mikkel', 'Dimitri', 'Nikolai', 'Pavel', 'Stefan',
  'Viktor', 'Sandro', 'Enzo', 'Matteo', 'Julien', 'Thierry', 'Cillian', 'Padraig', 'Lachlan',
  'Cooper', 'Ryder', 'Beau', 'Jett', 'Trey', 'DeShawn', 'Tavon', 'Zaire', 'Amare',
  'DaQuan', 'Isiah', 'Jabril', 'Khari', 'Akeem', 'Femi', 'Kelechi', 'Obinna', 'Chinedu',
] as const;

const SURNAMES_BLACK = [
  'Okafor', 'Acheampong', 'Agbaje', 'Aiyuk', 'Antetokounmpo', 'Bello', 'Bey', 'Bibbs', 'Emeka',
  'Enyiocha', 'Obi', 'Opala', 'Osei', 'Thornton', 'Avery', 'Atkins', 'Banks', 'Bass',
  'Battle', 'Beasley', 'Bell', 'Black', 'Booker', 'Boyd', 'Bradley', 'Branch', 'Briscoe',
  'Bryant', 'Bullock', 'Burton', 'Butler', 'Byrd', 'Caldwell', 'Calhoun', 'Calloway', 'Cash',
  'Chandler', 'Chisolm', 'Clay', 'Collier', 'Copeland', 'Cousins', 'Cunningham', 'Curry', 'Dantley',
  'Dawson', 'Dixon', 'Dobbins', 'Dockery', 'Dorsey', 'Drummond', 'Dudley', 'Dunbar', 'Durant',
  'Ellison', 'Ervin', 'Ewing', 'Ezell', 'Foreman', 'Franklin', 'Frazier', 'Funches', 'Gaines',
  'Gant', 'Garrett', 'Giles', 'Glenn', 'Hampton', 'Hardaway', 'Hargrove', 'Hawkins', 'Hendrix',
  'Hines', 'Holloway', 'Holt', 'Hubbard', 'Ingram', 'Irving', 'Jennings', 'Kemp', 'Kendrick',
  'Keys', 'Kidd', 'Kirkland', 'Langford', 'Lawson', 'Little', 'Love', 'Lowery', 'Mack',
  'Major', 'Mathis', 'McCoy', 'McGee', 'McKinney', 'Melton', 'Monroe', 'Moreland', 'Moses',
  'Mosley', 'Nabors', 'Nunn', 'Oneal', 'Pace', 'Perkins', 'Person', 'Pickett', 'Pinckney',
  'Pittman', 'Plummer', 'Poole', 'Posey', 'Powell', 'Prince', 'Pruitt', 'Ransom', 'Redmond',
  'Riggins', 'Roberson', 'Rollins', 'Scruggs', 'Settles', 'Singleton', 'Slayton', 'Snipes', 'Stallworth',
  'Starks', 'Suggs', 'Sykes', 'Terrell', 'Trice', 'Tyson', 'Westbrook', 'Whitfield', 'Wiggins',
  'Wilkerson', 'Witherspoon', 'Womack', 'Woodard', 'Woodson', 'Zanders', 'Adebayo', 'Okonkwo', 'Diallo',
  'Mensah', 'Owusu', 'Kamara', 'Toure', 'Mbaye', 'Ndiaye', 'Eze', 'Okeke', 'Chukwu',
  'Abubakar', 'Onyeka', 'Nwosu', 'Balogun', 'Adeyemi', 'Mwangi', 'Otieno', 'Koffi', 'Kone',
  'Diop', 'Gueye', 'Sarr', 'Cisse', 'Traore', 'Keita', 'Conde', 'Jallow', 'Sowe',
  'Jobe', 'Bojang', 'Boateng', 'Danso', 'Appiah', 'Asante', 'Quaye', 'Tagoe', 'Adjei',
  'Essien', 'Olawale', 'Adeyinka', 'Olumide', 'Chidi', 'Nnamdi', 'Ifeanyi', 'Seyi', 'Tunde',
  'Ashford', 'Bolden', 'Braxton', 'Chavis', 'Crenshaw', 'Dabney', 'Dandridge', 'Doss', 'Epps',
  'Faison', 'Givens', 'Gooden', 'Grier', 'Harrell', 'Haskins', 'Hightower', 'Hodge', 'Hollins',
  'Joiner', 'Lattimore', 'Ledbetter', 'Lovett', 'Magee', 'Mays', 'McAdoo', 'McCray', 'McMillan',
  'McNair', 'McRae', 'Merriweather', 'Mobley', 'Muhammad', 'Nance', 'Newell', 'Newsome', 'Nixon',
  'Norwood', 'Odom', 'Owens', 'Pippen', 'Portis', 'Powe', 'Presley', 'Pryor', 'Randle',
  'Reaves', 'Reddick', 'Reese', 'Riddick', 'Rivers', 'Rozier', 'Ruffin', 'Sasser', 'Sneed',
  'Spears', 'Stith', 'Stovall', 'Stringer', 'Tatum', 'Tillman', 'Tolbert', 'Toney', 'Traylor',
  'Treadwell', 'Tisdale', 'Toussaint', 'Tubbs', 'Vaughn', 'Vinson', 'Waiters', 'Waller', 'Ware',
  'Wesley', 'Whitmore', 'Winston', 'Wooten', 'Yancy', 'Zachary',
] as const;

const SURNAMES_HISPANIC = [
  'Alvarez', 'Bautista', 'Morales', 'Reyes', 'Diaz', 'Gomez', 'Lopez', 'Ortiz', 'Santos',
  'Vega', 'Bolivar', 'Camacho', 'Castillo', 'Cortez', 'Cruz', 'De Araujo', 'De La Cruz', 'Delgado',
  'Fernandez', 'Flores', 'Garcia', 'Guerrero', 'Gutierrez', 'Herrera', 'Iglesias', 'Jimenez', 'Marquez',
  'Martinez', 'Medina', 'Mejia', 'Mendoza', 'Molina', 'Mora', 'Munoz', 'Navarro', 'Ortega',
  'Pena', 'Pinto', 'Quintero', 'Ramirez', 'Rios', 'Rivera', 'Rojas', 'Rosario', 'Ruiz',
  'Sanchez', 'Santana', 'Santiago', 'Sarmiento', 'Silva', 'Solis', 'Soto', 'Trevino', 'Trujillo',
  'Valdez', 'Valerio', 'Ventura', 'Verdugo', 'Zamora', 'Zepeda', 'Zuniga', 'Acosta', 'Aguilar',
  'Alonso', 'Arellano', 'Arroyo', 'Avila', 'Barrera', 'Becerra', 'Bermudez', 'Bravo', 'Burgos',
  'Cardenas', 'Carrasco', 'Casillas', 'Cervantes', 'Chavez', 'Cisneros', 'Cordova', 'Corona', 'Corral',
  'Davalos', 'Deleon', 'Enriquez', 'Escalante', 'Esquivel', 'Fajardo', 'Franco', 'Galindo', 'Gallardo',
  'Garza', 'Godinez', 'Haro', 'Heredia', 'Hidalgo', 'Huerta', 'Juarez', 'Lebron', 'Ledesma',
  'Leyva', 'Lozano', 'Lugo', 'Macias', 'Madrid', 'Magana', 'Manzo', 'Mercado', 'Meza',
  'Montero', 'Nava', 'Nieto', 'Ocampo', 'Ochoa', 'Olivares', 'Orozco', 'Osorio', 'Parra',
  'Pedraza', 'Plascencia', 'Polanco', 'Portillo', 'Quezada', 'Quinones', 'Ramos', 'Rivas', 'Rocha',
  'Romo', 'Rosales', 'Saavedra', 'Saucedo', 'Serrano', 'Sierra', 'Solano', 'Suarez', 'Tovar',
  'Trejo', 'Uribe', 'Valdes', 'Valle', 'Vallejo', 'Varela', 'Venegas', 'Villalobos', 'Villarreal',
  'Zayas', 'Hernandez', 'Gonzalez', 'Rodriguez', 'Perez', 'Torres', 'Vasquez', 'Velasquez', 'Colon',
  'Padilla', 'Marin', 'Mendez', 'Carrillo', 'Dominguez', 'Estrada', 'Fuentes', 'Guzman', 'Leon',
  'Luna', 'Maldonado', 'Moreno', 'Nunez', 'Pacheco', 'Peralta', 'Pineda', 'Ponce', 'Salazar',
  'Sepulveda', 'Tapia', 'Tellez', 'Ulloa', 'Urbina', 'Valencia', 'Vargas', 'Villanueva', 'Yanez',
  'Ybarra', 'Benitez', 'Cabrera', 'Calderon', 'Cordero', 'Cuevas', 'Duarte', 'Escobar', 'Figueroa',
  'Galvez', 'Ibarra', 'Lara', 'Leal', 'Lucero', 'Mata', 'Montoya', 'Olvera', 'Palacios', 'Paz',
  'Quiroz', 'Rangel', 'Rendon', 'Robledo', 'Rubio', 'Salinas', 'Sedillo', 'Tamayo', 'Tejada', 'Toledo',
  'Valles', 'Vera', 'Zavala', 'Zelaya',
] as const;

const SURNAMES_EASTASIAN = [
  'Sato', 'Kim', 'Park', 'Chen', 'Cher', 'Han', 'Nakamura', 'Nguyen', 'Zhang',
  'Aoki', 'Bae', 'Chin', 'Chou', 'Feng', 'Fong', 'Fujita', 'Gao', 'Hwang',
  'Ito', 'Kato', 'Kwon', 'Lam', 'Lau', 'Leung', 'Luo', 'Maeda', 'Matsuda',
  'Mori', 'Nakano', 'Ono', 'Ryu', 'Saito', 'Shen', 'Shimizu', 'Tamura', 'Tsai',
  'Wong', 'Xie', 'Yamada', 'Yamaguchi', 'Yip', 'Yoo', 'Yoshida', 'Yuan', 'Suzuki', 'Tanaka',
  'Watanabe', 'Takahashi', 'Kobayashi', 'Yamamoto', 'Choi', 'Jung', 'Kang', 'Cho', 'Yoon',
  'Jang', 'Lim', 'Oh', 'Seo', 'Shin', 'Song', 'Wang', 'Li', 'Liu', 'Yang', 'Huang', 'Wu',
  'Zhou', 'Xu', 'Sun', 'Ma', 'Zhu', 'Guo', 'Lin', 'Chang', 'Chiang', 'Tran', 'Pham', 'Vu',
  'Dang', 'Bui', 'Ngo', 'Do', 'Hoang', 'Vo', 'Duong', 'Won',
] as const;

const SURNAMES_SOUTHASIAN = [
  'Patel', 'Agarwal', 'Ahuja', 'Anand', 'Bose', 'Chandra', 'Das', 'Dutta', 'Gandhi',
  'Goswami', 'Jain', 'Joshi', 'Kulkarni', 'Malhotra', 'Mishra', 'Naidu', 'Nanda', 'Nayak',
  'Pandey', 'Pillai', 'Prasad', 'Rajan', 'Saxena', 'Sethi', 'Sinha', 'Srinivasan', 'Thakur',
  'Tripathi', 'Upadhyay', 'Varghese', 'Venkatesh', 'Yadav', 'Singh', 'Kaur', 'Kumar', 'Sharma',
  'Gupta', 'Verma', 'Reddy', 'Rao', 'Nair', 'Menon', 'Iyer', 'Desai', 'Shah', 'Mehta', 'Chacko',
  'Chopra', 'Kapoor', 'Bhatia', 'Malik', 'Syed', 'Hussain', 'Iqbal', 'Farooq', 'Banerjee',
  'Chatterjee', 'Mukherjee',
] as const;

const SURNAMES_MIDDLEEASTERN = [
  'Abdul', 'Asik', 'Abbas', 'Ahmed', 'Ahmet', 'Ali', 'Amini', 'Aziz', 'Bahrami',
  'Bakr', 'Celik', 'Darwish', 'Demir', 'Ebrahimi', 'Farouk', 'Ghanem', 'Habib', 'Haddad',
  'Hamdan', 'Hamed', 'Hashem', 'Hassan', 'Hejazi', 'Hussein', 'Jabbar', 'Jafari', 'Jalili',
  'Karim', 'Karimi', 'Kaya', 'Kazemi', 'Khalil', 'Khatib', 'Mahmoud', 'Mansour', 'Mohamed',
  'Mohammed', 'Moradi', 'Moussa', 'Nader', 'Nasser', 'Ozdemir', 'Qasim', 'Rahim', 'Rahimi',
  'Rahman', 'Rashad', 'Rashid', 'Rezaei', 'Sadiq', 'Sahin', 'Said', 'Saleh', 'Salem',
  'Samir', 'Shaheen', 'Sharif', 'Soltan', 'Suleiman', 'Taleb', 'Yilmaz', 'Yousef', 'Zaki',
  'Zaman', 'Farah', 'Osman',
] as const;

const SURNAMES_WHITE = [
  'Vance', 'Mercer', 'Kovac', 'Sterling', 'Lindqvist', 'Gobert', 'Keller', 'Walsh', 'Kowalski',
  'Bauer', 'Miller', 'Quinn', 'Ziegler', 'Bach', 'Baxley', 'Bean', 'Beck', 'Bird',
  'Blake', 'Bone', 'Boone', 'Boswell', 'Bowen', 'Bragg', 'Broome', 'Buckley', 'Burns',
  'Cameron', 'Cane', 'Chase', 'Chevalier', 'Christie', 'Clifford', 'Coffey', 'Cohen', 'Compton',
  'Conley', 'Corrigan', 'Craig', 'Cross', 'Curley', 'Curtis', 'Cutler', 'Dailey', 'Dame',
  'Decker', 'Dempsey', 'Denton', 'Desrosiers', 'Devine', 'Dolan', 'Donovan', 'Duval', 'Dwyer',
  'Eagles', 'Easton', 'Egan', 'Ekeler', 'Emery', 'Ennis', 'Esposito', 'Fairchild', 'Falk',
  'Farmer', 'Faulkner', 'Ferris', 'Fielder', 'Finch', 'Fischer', 'Fitzgerald', 'Fleming', 'Flynn',
  'Forrest', 'Fountain', 'Fox', 'Frances', 'Frost', 'Frye', 'Fuller', 'Furman', 'Gallagher',
  'Galloway', 'Gardner', 'Garrison', 'Gauthier', 'Gearhart', 'George', 'Gibbs', 'Gibson', 'Gilbert',
  'Gillespie', 'Godfrey', 'Goldman', 'Goodman', 'Grayson', 'Greene', 'Griffith', 'Groves', 'Guilfoyle',
  'Gunter', 'Haines', 'Haley', 'Harding', 'Harmon', 'Hart', 'Hayden', 'Hickman', 'Higgins',
  'Hobbs', 'Hoffman', 'Hogan', 'Holmes', 'Hook', 'Hoover', 'Hornsby', 'Houck', 'Hull',
  'Hunt', 'Huntley', 'Huskins', 'Hutchinson', 'Hyde', 'Ireland', 'Isbell', 'Izzo', 'Jacobs',
  'Jaffe', 'Jarvis', 'Johnston', 'Joyce', 'Judge', 'Kane', 'Kavanagh', 'Kennedy', 'Kerr',
  'Kilmer', 'Kinney', 'Kirk', 'Kissel', 'Knight', 'Kobe', 'Koch', 'Kruger', 'Kucharski',
  'LaBella', 'Lambert', 'Lane', 'Lang', 'Larkin', 'Larson', 'Leach', 'Lindberg', 'Lynch',
  'Mabee', 'MacDonald', 'Madison', 'Mahoney', 'Mann', 'Marsh', 'Maslin', 'Massie', 'May',
  'McAllister', 'McBride', 'McCall', 'McCarthy', 'McConnell', 'McDermott', 'McDonald', 'McGrath', 'McKay',
  'McLean', 'McLeod', 'McMahon', 'McNeil', 'Meyer', 'Morrison', 'Morrissey', 'Muller', 'Murphy',
  'Musselman', 'Newman', 'Nightingale', 'Niles', 'Noble', 'Nolan', 'Norris', 'North', 'Obrien',
  'Odell', 'Ogden', 'Olson', 'Olsen', 'Osborne', 'Owen', 'Packer', 'Page', 'Palmer',
  'Parsons', 'Pauley', 'Pennington', 'Perrin', 'Peterson', 'Phelps', 'Pike', 'Potter', 'Pratt',
  'Preston', 'Prior', 'Puckett', 'Pulley', 'Ratliff', 'Raymond', 'Rhodes', 'Riddle', 'Ripley',
  'Robertson', 'Romano', 'Rooker', 'Rooney', 'Rosen', 'Roth', 'Rowe', 'Rowland', 'Royce',
  'Runyon', 'Ryan', 'Savage', 'Sawyer', 'Schmidt', 'Schneider', 'Seabrook', 'Sears', 'Sellers',
  'Shade', 'Shea', 'Sheridan', 'Sherman', 'Short', 'Shuler', 'Sikes', 'Snow', 'Snyder',
  'South', 'St. John', 'Stanley', 'Stanton', 'Starr', 'Steele', 'Stevens', 'Stone', 'Stout',
  'Stuart', 'Sumner', 'Sweeney', 'Swift', 'Tanner', 'Tapley', 'Temple', 'Tennant', 'Thorne',
  'Thorpe', 'Tiller', 'Todd', 'Travis', 'Trull', 'Turpin', 'Underwood', 'VanDyke', 'Venable',
  'Vickers', 'Volpe', 'Wagner', 'Wainwright', 'Wakefield', 'Walls', 'Walters', 'Warner', 'Webster',
  'Weeks', 'Weiss', 'Welch', 'Wheeler', 'Whittaker', 'Wilcox', 'Will', 'Winters', 'Wirth',
  'Wise', 'Wolf', 'Wolfe', 'Wood', 'Wyatt', 'Yates', 'Zell', 'Zimmerman', 'Zorn',
  'Brennan', 'Callahan', 'Donnelly', 'Fitzpatrick', 'Hennessy', 'Kessler', 'Lombardi', 'Mancini', 'Novak',
  'O\'Donnell', 'Petrov', 'Ricci', 'Sorensen', 'Sullivan', 'Weber', 'Zielinski',
] as const;

/** Surnames shared across groups, with seeded heritage weights. */
export const MIXED_SURNAMES: readonly SurnameEntry[] = [
  { name: 'Brown', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Jackson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Washington', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Robinson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Harris', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Coleman', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Brooks', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Hayes', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Howard', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Jenkins', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Turner', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Walker', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Young', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Carter', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Davis', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Duncan', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Green', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Griffin', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Hill', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'King', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Lewis', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Moore', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Parker', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Reed', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Ross', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Russell', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Sanders', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Simmons', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Taylor', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Thompson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Watson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'White', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Williams', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Wilson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Woods', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Wright', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Freeman', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Marshall', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Jordan', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Edwards', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Jefferson', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Joseph', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Gordon', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Douglas', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Wallace', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Martin', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Stewart', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Warren', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Armstrong', heritage: { black: 0.55, white: 0.4, hispanic: 0.05 } },
  { name: 'Bennett', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Foster', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Nelson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Adams', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Anderson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Baker', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Barrett', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Campbell', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Chapman', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Clarke', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Cook', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Ellis', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Graham', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Grant', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Graves', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Hamilton', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Harrison', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Harvey', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Henderson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Holland', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Hudson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Hughes', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'James', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Johnson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Jones', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lawrence', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Leonard', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lester', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lindsey', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Livingston', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lloyd', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Logan', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Long', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lucas', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Malone', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Manning', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Matthews', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Maxwell', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'McClain', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Meadows', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Means', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Meeks', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Merritt', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Miles', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Mills', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Montgomery', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Moss', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Murray', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Napier', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Nash', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Neal', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Neely', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Newton', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Nichols', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Patterson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Patton', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Payne', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Pearson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Peebles', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Perry', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Pierce', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Porter', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Randolph', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Ray', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Reeves', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Reid', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Rice', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Richards', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Richardson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Riley', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Robbins', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Roberts', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Rogers', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Sampson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Sanford', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Scott', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Shannon', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Sharp', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Shaw', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Sheffield', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Shepard', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Shephard', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Shields', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Simpson', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Slater', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Smart', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Smith', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Spencer', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Stephens', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Strickland', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Strong', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Styles', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Sutton', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Talley', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Townsend', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Triplett', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Tucker', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Tyler', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Valentine', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Vincent', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Wade', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Walton', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Warfield', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Watkins', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Watts', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Wayne', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Webb', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Wells', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'West', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Whitaker', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Whitley', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Wiley', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Willis', heritage: { black: 0.4, white: 0.55, hispanic: 0.05 } },
  { name: 'Lee', heritage: { eastAsian: 0.7, white: 0.25, black: 0.05 } },
  { name: 'Khan', heritage: { southAsian: 0.55, middleEastern: 0.35, white: 0.1 } },
  { name: 'Omar', heritage: { middleEastern: 0.5, black: 0.3, white: 0.2 } },
  { name: 'Jean-Baptiste', heritage: { black: 0.6, white: 0.15, hispanic: 0.25 } },
  { name: 'Gill', heritage: { southAsian: 0.5, white: 0.4, black: 0.1 } },
];

/** Every pool surname with its heritage field. */
export const LAST_NAMES: readonly SurnameEntry[] = [
  ...SURNAMES_BLACK.map((name): SurnameEntry => ({ name, heritage: { black: 1 } })),
  ...SURNAMES_HISPANIC.map((name): SurnameEntry => ({ name, heritage: { hispanic: 1 } })),
  ...SURNAMES_EASTASIAN.map((name): SurnameEntry => ({ name, heritage: { eastAsian: 1 } })),
  ...SURNAMES_SOUTHASIAN.map((name): SurnameEntry => ({ name, heritage: { southAsian: 1 } })),
  ...SURNAMES_MIDDLEEASTERN.map((name): SurnameEntry => ({ name, heritage: { middleEastern: 1 } })),
  ...SURNAMES_WHITE.map((name): SurnameEntry => ({ name, heritage: { white: 1 } })),
  ...MIXED_SURNAMES,
];

export const FIRST_NAME_POOL: readonly string[] = [...new Set(FIRST_NAMES)];
export const LAST_NAME_POOL: readonly string[] = LAST_NAMES.map((entry) => entry.name);

function surnameKey(lastName: string): string {
  return lastName
    .trim()
    .toLowerCase()
    .replace(/[.'\u2019]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ');
}

const SURNAME_LOOKUP = new Map<string, HeritageWeights>();
for (const entry of LAST_NAMES) SURNAME_LOOKUP.set(surnameKey(entry.name), entry.heritage);

/** Heritage weights for a surname. Falls back to a broad mix for unknown names. */
export function surnameHeritageWeights(lastName: string): HeritageWeights {
  const key = surnameKey(lastName);
  const direct = SURNAME_LOOKUP.get(key);
  if (direct) return direct;
  const parts = key.split(' ');
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    const sub = SURNAME_LOOKUP.get(last);
    if (sub) return sub;
  }
  return FALLBACK_HERITAGE_WEIGHTS;
}

/** Most likely heritage for a surname (ties follow HERITAGE_ORDER). */
export function heritageForLastName(lastName: string): Heritage {
  const weights = surnameHeritageWeights(lastName);
  let best: Heritage = HERITAGE_ORDER[0];
  let bestWeight = -1;
  for (const h of HERITAGE_ORDER) {
    const w = weights[h] ?? 0;
    if (w > bestWeight) {
      best = h;
      bestWeight = w;
    }
  }
  return best;
}

/** Seeded weighted pick over heritage weights. */
export function pickHeritage(rng: () => number, weights: HeritageWeights): Heritage {
  const entries = HERITAGE_ORDER.map((h) => [h, weights[h] ?? 0] as const).filter(([, w]) => w > 0);
  if (entries.length === 0) return 'white';
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [h, w] of entries) {
    roll -= w;
    if (roll < 0) return h;
  }
  return entries[entries.length - 1][0];
}
