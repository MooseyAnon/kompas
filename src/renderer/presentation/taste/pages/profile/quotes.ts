/**
 * Pop-culture pep talks for the Profile garden: anime, TV, film, books and
 * famous people. One shows each day; clicking it shows another.
 */
export type Quote = { text: string; by: string; from: string };

export const QUOTES: Quote[] = [
  {
    text: "I'm not gonna run away, I never go back on my word! That's my nindo: my ninja way!",
    by: 'Naruto Uzumaki',
    from: 'Naruto',
  },
  {
    text: "Hard work is worthless for those that don't believe in themselves.",
    by: 'Naruto Uzumaki',
    from: 'Naruto',
  },
  {
    text: 'A dropout will beat a genius through hard work.',
    by: 'Rock Lee',
    from: 'Naruto',
  },
  {
    text: "I'm gonna be King of the Pirates!",
    by: 'Monkey D. Luffy',
    from: 'One Piece',
  },
  {
    text: "If you don't take risks, you can't create a future!",
    by: 'Monkey D. Luffy',
    from: 'One Piece',
  },
  {
    text: 'No matter how deep the night, it always turns to day.',
    by: 'Brook',
    from: 'One Piece',
  },
  {
    text: "People's dreams… never end!",
    by: 'Marshall D. Teach',
    from: 'One Piece',
  },
  {
    text: 'A lesson without pain is meaningless.',
    by: 'Edward Elric',
    from: 'Fullmetal Alchemist: Brotherhood',
  },
  {
    text: "Stand up and walk. Keep moving forward. You've got two good legs.",
    by: 'Edward Elric',
    from: 'Fullmetal Alchemist: Brotherhood',
  },
  {
    text: "Once you've met someone you never really forget them.",
    by: 'Zeniba',
    from: 'Spirited Away',
  },
  {
    text: 'We each need to find our own inspiration.',
    by: 'Ursula',
    from: "Kiki's Delivery Service",
  },
  {
    text: 'Always believe in yourself. Do this and no matter where you are, you will have nothing to fear.',
    by: 'The Baron',
    from: 'The Cat Returns',
  },
  {
    text: 'Talent is something you make bloom, instinct is something you polish.',
    by: 'Tooru Oikawa',
    from: 'Haikyuu!!',
  },
  {
    text: "As long as I'm here, you're invincible!",
    by: 'Tobio Kageyama',
    from: 'Haikyuu!!',
  },
  {
    text: "Whatever you lose, you'll find it again. But what you throw away you'll never get back.",
    by: 'Kenshin Himura',
    from: 'Rurouni Kenshin',
  },
  { text: 'Go beyond! Plus Ultra!', by: 'All Might', from: 'My Hero Academia' },
  {
    text: "It's fine now. Why? Because I am here!",
    by: 'All Might',
    from: 'My Hero Academia',
  },
  { text: 'You can become a hero.', by: 'All Might', from: 'My Hero Academia' },
  {
    text: "If you don't fight, you can't win!",
    by: 'Eren Yeager',
    from: 'Attack on Titan',
  },
  {
    text: "Don't give up. There's no shame in falling down! True shame is to not stand up again!",
    by: 'Shintaro Midorima',
    from: "Kuroko's Basketball",
  },
  {
    text: 'Power comes in response to a need, not a desire.',
    by: 'Goku',
    from: 'Dragon Ball Z',
  },
  {
    text: "Don't believe in yourself. Believe in me, who believes in you!",
    by: 'Kamina',
    from: 'Gurren Lagann',
  },
  {
    text: 'Fear is not evil. It tells you what your weakness is.',
    by: 'Gildarts Clive',
    from: 'Fairy Tail',
  },
  {
    text: 'Being weak is nothing to be ashamed of. Staying weak is!',
    by: 'Fuegoleon Vermillion',
    from: 'Black Clover',
  },
  {
    text: 'Surpass your limits. Right here, right now!',
    by: 'Yami Sukehiro',
    from: 'Black Clover',
  },
  {
    text: 'Set your heart ablaze.',
    by: 'Kyojuro Rengoku',
    from: 'Demon Slayer',
  },
  {
    text: "I'll leave tomorrow's problems to tomorrow's me.",
    by: 'Saitama',
    from: 'One-Punch Man',
  },
  { text: 'I choose you!', by: 'Ash Ketchum', from: 'Pokémon' },
  {
    text: 'If you just keep moving, you will come to a better place.',
    by: 'Uncle Iroh',
    from: 'Avatar: The Last Airbender',
  },
  {
    text: 'Life happens wherever you are, whether you make it or not.',
    by: 'Uncle Iroh',
    from: 'Avatar: The Last Airbender',
  },
  {
    text: 'Sucking at something is the first step towards being sorta good at something.',
    by: 'Jake the Dog',
    from: 'Adventure Time',
  },
  { text: 'Be a goldfish.', by: 'Ted Lasso', from: 'Ted Lasso' },
  { text: 'I believe in believe.', by: 'Ted Lasso', from: 'Ted Lasso' },
  { text: "Treat yo' self.", by: 'Tom & Donna', from: 'Parks and Recreation' },
  {
    text: 'Never half-ass two things. Whole-ass one thing.',
    by: 'Ron Swanson',
    from: 'Parks and Recreation',
  },
  {
    text: "We need to remember what's important in life: friends, waffles, work.",
    by: 'Leslie Knope',
    from: 'Parks and Recreation',
  },
  {
    text: 'Would I rather be feared or loved? Easy. Both.',
    by: 'Michael Scott',
    from: 'The Office',
  },
  { text: 'PIVOT!', by: 'Ross Geller', from: 'Friends' },
  {
    text: "Welcome to the real world. It sucks. You're gonna love it.",
    by: 'Monica Geller',
    from: 'Friends',
  },
  { text: "Life's short. Talk fast.", by: '', from: 'Gilmore Girls' },
  {
    text: 'Cool. Cool cool cool.',
    by: 'Jake Peralta',
    from: 'Brooklyn Nine-Nine',
  },
  {
    text: 'Challenge accepted!',
    by: 'Barney Stinson',
    from: 'How I Met Your Mother',
  },
  {
    text: "We're all stories in the end. Just make it a good one, eh?",
    by: 'The Doctor',
    from: 'Doctor Who',
  },
  { text: 'The game is on!', by: 'Sherlock Holmes', from: 'Sherlock' },
  { text: "Friends don't lie.", by: 'Eleven', from: 'Stranger Things' },
  {
    text: "I don't play the odds, I play the man.",
    by: 'Harvey Specter',
    from: 'Suits',
  },
  {
    text: "If you don't like what's being said, change the conversation.",
    by: 'Don Draper',
    from: 'Mad Men',
  },
  {
    text: "Clear eyes, full hearts, can't lose.",
    by: 'Coach Taylor',
    from: 'Friday Night Lights',
  },
  {
    text: "If you can't love yourself, how in the hell you gonna love somebody else?",
    by: 'RuPaul',
    from: "RuPaul's Drag Race",
  },
  {
    text: 'What we do in life echoes in eternity.',
    by: 'Maximus',
    from: 'Gladiator',
  },
  { text: 'Just keep swimming.', by: 'Dory', from: 'Finding Nemo' },
  { text: 'To infinity and beyond!', by: 'Buzz Lightyear', from: 'Toy Story' },
  { text: 'Anyone can cook.', by: 'Gusteau', from: 'Ratatouille' },
  {
    text: 'If you focus on what you left behind, you will never be able to see what lies ahead.',
    by: 'Gusteau',
    from: 'Ratatouille',
  },
  {
    text: 'Yesterday is history, tomorrow is a mystery, but today is a gift.',
    by: 'Master Oogway',
    from: 'Kung Fu Panda',
  },
  {
    text: "There is no secret ingredient. It's just you.",
    by: 'Po',
    from: 'Kung Fu Panda',
  },
  {
    text: 'The past can hurt. But you can either run from it, or learn from it.',
    by: 'Rafiki',
    from: 'The Lion King',
  },
  { text: 'Remember who you are.', by: 'Mufasa', from: 'The Lion King' },
  { text: 'Do. Or do not. There is no try.', by: 'Yoda', from: 'Star Wars' },
  {
    text: 'All we have to decide is what to do with the time that is given us.',
    by: 'Gandalf',
    from: 'The Lord of the Rings',
  },
  {
    text: 'Even the smallest person can change the course of the future.',
    by: 'Galadriel',
    from: 'The Lord of the Rings',
  },
  {
    text: "There's some good in this world, and it's worth fighting for.",
    by: 'Samwise Gamgee',
    from: 'The Lord of the Rings',
  },
  {
    text: 'It is our choices that show what we truly are, far more than our abilities.',
    by: 'Albus Dumbledore',
    from: 'Harry Potter',
  },
  {
    text: 'It does not do to dwell on dreams and forget to live.',
    by: 'Albus Dumbledore',
    from: 'Harry Potter',
  },
  { text: "What, like it's hard?", by: 'Elle Woods', from: 'Legally Blonde' },
  {
    text: 'You must always have faith in yourself.',
    by: 'Elle Woods',
    from: 'Legally Blonde',
  },
  {
    text: "Life moves pretty fast. If you don't stop and look around once in a while, you could miss it.",
    by: 'Ferris Bueller',
    from: "Ferris Bueller's Day Off",
  },
  {
    text: 'Carpe diem. Seize the day, boys.',
    by: 'John Keating',
    from: 'Dead Poets Society',
  },
  {
    text: 'Why do we fall? So we can learn to pick ourselves up.',
    by: 'Thomas Wayne',
    from: 'Batman Begins',
  },
  {
    text: 'With great power comes great responsibility.',
    by: 'Uncle Ben',
    from: 'Spider-Man',
  },
  {
    text: 'Anyone can wear the mask.',
    by: 'Miles Morales',
    from: 'Spider-Man: Into the Spider-Verse',
  },
  {
    text: "That's all it is, Miles. A leap of faith.",
    by: 'Peter B. Parker',
    from: 'Spider-Man: Into the Spider-Verse',
  },
  {
    text: 'I can do this all day.',
    by: 'Steve Rogers',
    from: 'Captain America',
  },
  { text: 'Whatever it takes.', by: 'The Avengers', from: 'Avengers: Endgame' },
  { text: 'Wakanda forever!', by: '', from: 'Black Panther' },
  { text: 'Adventure is out there!', by: 'Ellie', from: 'Up' },
  {
    text: 'The flower that blooms in adversity is the most rare and beautiful of all.',
    by: 'The Emperor',
    from: 'Mulan',
  },
  { text: 'Some people are worth melting for.', by: 'Olaf', from: 'Frozen' },
  {
    text: 'Ohana means family. Family means nobody gets left behind.',
    by: 'Lilo',
    from: 'Lilo & Stitch',
  },
  {
    text: "You're braver than you believe, stronger than you seem, and smarter than you think.",
    by: 'Christopher Robin',
    from: "Pooh's Grand Adventure",
  },
  {
    text: 'People say nothing is impossible, but I do nothing every day.',
    by: 'Winnie the Pooh',
    from: 'Winnie the Pooh',
  },
  { text: 'Keep moving forward.', by: 'Lewis', from: 'Meet the Robinsons' },
  {
    text: 'From failure, you learn. From success, not so much.',
    by: '',
    from: 'Meet the Robinsons',
  },
  {
    text: 'Have courage and be kind.',
    by: "Cinderella's mother",
    from: 'Cinderella',
  },
  { text: 'Seize your moment.', by: 'Ernesto de la Cruz', from: 'Coco' },
  {
    text: 'The only way to get what you want in this world is through hard work.',
    by: 'Tiana',
    from: 'The Princess and the Frog',
  },
  { text: 'Anyone can be anything.', by: 'Judy Hopps', from: 'Zootopia' },
  {
    text: "If we're kind and polite, the world will be right.",
    by: 'Paddington',
    from: 'Paddington 2',
  },
  {
    text: 'Luck favours the prepared, darling.',
    by: 'Edna Mode',
    from: 'The Incredibles',
  },
  { text: "I'm Kenough.", by: 'Ken', from: 'Barbie' },
  {
    text: 'May the odds be ever in your favour.',
    by: 'Effie Trinket',
    from: 'The Hunger Games',
  },
  {
    text: 'Hope is the only thing stronger than fear.',
    by: 'President Snow',
    from: 'The Hunger Games',
  },
  {
    text: "You've always had the power, my dear. You just had to learn it for yourself.",
    by: 'Glinda',
    from: 'The Wizard of Oz',
  },
  { text: 'The limit does not exist.', by: 'Cady Heron', from: 'Mean Girls' },
  {
    text: 'You is kind. You is smart. You is important.',
    by: 'Aibileen Clark',
    from: 'The Help',
  },
  {
    text: "It ain't about how hard you hit. It's about how hard you can get hit and keep moving forward.",
    by: 'Rocky Balboa',
    from: 'Rocky Balboa',
  },
  {
    text: 'You got a dream, you gotta protect it.',
    by: 'Chris Gardner',
    from: 'The Pursuit of Happyness',
  },
  { text: 'If you build it, he will come.', by: '', from: 'Field of Dreams' },
  { text: 'Failure is not an option.', by: 'Gene Kranz', from: 'Apollo 13' },
  {
    text: "Why, sometimes I've believed as many as six impossible things before breakfast.",
    by: 'The White Queen',
    from: 'Through the Looking-Glass',
  },
  {
    text: "I'm not afraid of storms, for I'm learning how to sail my ship.",
    by: 'Amy March',
    from: 'Little Women',
  },
  {
    text: 'When you want something, all the universe conspires in helping you to achieve it.',
    by: 'Paulo Coelho',
    from: 'The Alchemist',
  },
  {
    text: 'I am no bird; and no net ensnares me.',
    by: 'Jane Eyre',
    from: 'Jane Eyre',
  },
  {
    text: 'Tomorrow is another day.',
    by: "Scarlett O'Hara",
    from: 'Gone with the Wind',
  },
  {
    text: 'Tomorrow is always fresh, with no mistakes in it yet.',
    by: 'Anne Shirley',
    from: 'Anne of Green Gables',
  },
  {
    text: 'Not all those who wander are lost.',
    by: 'J.R.R. Tolkien',
    from: 'The Fellowship of the Ring',
  },
  {
    text: "Those who don't believe in magic will never find it.",
    by: 'Roald Dahl',
    from: 'The Minpins',
  },
  {
    text: 'We are the music makers, and we are the dreamers of dreams.',
    by: 'Willy Wonka',
    from: 'Willy Wonka & the Chocolate Factory',
  },
  {
    text: 'Float like a butterfly, sting like a bee.',
    by: 'Muhammad Ali',
    from: '',
  },
  { text: 'Rest at the end, not in the middle.', by: 'Kobe Bryant', from: '' },
  {
    text: 'Champions keep playing until they get it right.',
    by: 'Billie Jean King',
    from: '',
  },
  { text: 'Pressure is a privilege.', by: 'Billie Jean King', from: '' },
  {
    text: "Hard days are the best because that's when champions are made.",
    by: 'Gabby Douglas',
    from: '',
  },
  {
    text: "You miss 100% of the shots you don't take.",
    by: 'Wayne Gretzky — Michael Scott',
    from: '',
  },
  {
    text: "I've failed over and over and over again in my life. And that is why I succeed.",
    by: 'Michael Jordan',
    from: '',
  },
  {
    text: 'Never let the fear of striking out keep you from playing the game.',
    by: 'Babe Ruth',
    from: '',
  },
  {
    text: 'Think like a queen. A queen is not afraid to fail.',
    by: 'Oprah Winfrey',
    from: '',
  },
  { text: 'Turn your wounds into wisdom.', by: 'Oprah Winfrey', from: '' },
  {
    text: "I don't like to gamble, but if there's one thing I'm willing to bet on, it's myself.",
    by: 'Beyoncé',
    from: '',
  },
  {
    text: "If you don't like the road you're walking, start paving another one.",
    by: 'Dolly Parton',
    from: '',
  },
  {
    text: 'Find out who you are and do it on purpose.',
    by: 'Dolly Parton',
    from: '',
  },
  {
    text: 'Never be ashamed of trying. Effortlessness is a myth.',
    by: 'Taylor Swift',
    from: 'NYU commencement',
  },
  {
    text: "Don't you ever let a soul in the world tell you that you can't be exactly who you are.",
    by: 'Lady Gaga',
    from: '',
  },
  {
    text: "You can fail at what you don't want, so you might as well take a chance on doing what you love.",
    by: 'Jim Carrey',
    from: '',
  },
  { text: "Be so good they can't ignore you.", by: 'Steve Martin', from: '' },
  { text: 'Stay hungry, stay foolish.', by: 'Steve Jobs', from: '' },
  {
    text: 'The only way to do great work is to love what you do.',
    by: 'Steve Jobs',
    from: '',
  },
  {
    text: "Your time is limited, so don't waste it living someone else's life.",
    by: 'Steve Jobs',
    from: '',
  },
  {
    text: 'Done is better than perfect.',
    by: 'Sheryl Sandberg',
    from: 'Lean In',
  },
  {
    text: "What would you do if you weren't afraid?",
    by: 'Sheryl Sandberg',
    from: 'Lean In',
  },
  {
    text: "If you're offered a seat on a rocket ship, don't ask what seat! Just get on.",
    by: 'Eric Schmidt',
    from: 'via Lean In',
  },
  {
    text: 'The best way to predict the future is to invent it.',
    by: 'Alan Kay',
    from: '',
  },
  {
    text: "Skills can be taught. Character you either have or you don't have.",
    by: 'Anthony Bourdain',
    from: '',
  },
  {
    text: "I didn't get there by wishing for it or hoping for it, but by working for it.",
    by: 'Estée Lauder',
    from: '',
  },
  {
    text: 'In order to be irreplaceable one must always be different.',
    by: 'Coco Chanel',
    from: '',
  },
  {
    text: 'You gotta have style. It helps you get down the stairs.',
    by: 'Diana Vreeland',
    from: '',
  },
  { text: 'Nothing will work unless you do.', by: 'Maya Angelou', from: '' },
  {
    text: 'You must do the thing you think you cannot do.',
    by: 'Eleanor Roosevelt',
    from: '',
  },
  {
    text: 'The most difficult thing is the decision to act, the rest is merely tenacity.',
    by: 'Amelia Earhart',
    from: '',
  },
  {
    text: 'Nothing in life is to be feared, it is only to be understood.',
    by: 'Marie Curie',
    from: '',
  },
  {
    text: 'The way to get started is to quit talking and begin doing.',
    by: 'Walt Disney',
    from: '',
  },
  {
    text: 'Start where you are. Use what you have. Do what you can.',
    by: 'Arthur Ashe',
    from: '',
  },
  {
    text: "Don't watch the clock; do what it does. Keep going.",
    by: 'Sam Levenson',
    from: '',
  },
  {
    text: "If opportunity doesn't knock, build a door.",
    by: 'Milton Berle',
    from: '',
  },
  {
    text: "Everything you've ever wanted is on the other side of fear.",
    by: 'George Addair',
    from: '',
  },
  {
    text: 'Doubt kills more dreams than failure ever will.',
    by: 'Suzy Kassem',
    from: '',
  },
  {
    text: "Shoot for the moon. Even if you miss, you'll land among the stars.",
    by: 'Les Brown',
    from: '',
  },
  {
    text: "I'm not telling you it's going to be easy, I'm telling you it's going to be worth it.",
    by: 'Art Williams',
    from: '',
  },
  {
    text: 'It does not matter how slowly you go as long as you do not stop.',
    by: 'Confucius',
    from: '',
  },
  {
    text: 'The journey of a thousand miles begins with one step.',
    by: 'Lao Tzu',
    from: '',
  },
];

/** Today's quote: a new one each day, the same all day. */
export function quoteOfTheDay(now: Date): number {
  const start = Date.UTC(now.getFullYear(), 0, 0);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const day = Math.round((today - start) / 86_400_000);
  return (now.getFullYear() * 366 + day) % QUOTES.length;
}
