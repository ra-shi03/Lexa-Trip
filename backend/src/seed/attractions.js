/* eslint-disable no-console */
/**
 * Starter tourist attractions for the Udaipur pilot. Run: npm run seed:attractions
 *
 * Safe on a live database: it only adds attractions that are missing, always as DRAFTS (not public),
 * and never changes or removes anything. Only long-established facts are filled in. Timings, entry
 * fees and photos are left empty for an editor to add after checking them.
 */
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import Admin from '../models/Admin.js';
import { City } from '../models/Location.js';
import SeoAttraction from '../models/seo/SeoAttraction.js';
import { saveEntity } from '../services/seo/content.service.js';

const UDAIPUR = [
  {
    name: 'City Palace',
    kind: 'Palace',
    shortDescription: 'A large palace complex on the eastern bank of Lake Pichola, built up by successive rulers of Mewar. Part of it is now a museum.',
    description: [
      'The City Palace stands on the eastern bank of Lake Pichola. Maharana Udai Singh II began it in the 16th century, and later rulers kept adding courtyards, balconies and towers.',
      'Part of the complex is a museum, and its upper levels look out over the lake and the old city.',
    ],
  },
  {
    name: 'Lake Pichola',
    kind: 'Lake',
    shortDescription: 'The man-made lake at the heart of Udaipur, with island palaces, ghats and boat rides past the old city.',
    description: [
      'Lake Pichola is a man-made lake, first created in the 14th century and later enlarged. The old city, its ghats and the City Palace line its shore.',
      'The Lake Palace and Jag Mandir stand on islands in the lake, and boat rides are a popular way to see the city from the water.',
    ],
  },
  {
    name: 'Jag Mandir',
    kind: 'Island palace',
    shortDescription: 'A 17th-century palace on an island in Lake Pichola, reached by boat.',
    description: [
      'Jag Mandir is a palace on an island in Lake Pichola, built mainly in the 17th century. It is reached by boat.',
      'From the island you can look back at the City Palace and the old city along the shore.',
    ],
  },
  {
    name: 'Sajjangarh Monsoon Palace',
    kind: 'Palace',
    shortDescription: 'A hilltop palace named after Maharana Sajjan Singh, with wide views over Udaipur and its lakes.',
    description: [
      'Sajjangarh, often called the Monsoon Palace, is a hilltop palace built in the late 19th century and named after Maharana Sajjan Singh.',
      'The hill around it is part of the Sajjangarh wildlife sanctuary, and the palace gives wide views over Udaipur and its lakes.',
    ],
  },
  {
    name: 'Fateh Sagar Lake',
    kind: 'Lake',
    shortDescription: 'A man-made lake to the north of Lake Pichola, with small islands and a lakeside road for evening walks.',
    description: [
      'Fateh Sagar is a man-made lake to the north of Lake Pichola, named after Maharana Fateh Singh.',
      'It has small islands, one of them with Nehru Garden, and the road along its bank is a popular place for an evening walk.',
    ],
  },
  {
    name: 'Saheliyon ki Bari',
    kind: 'Garden',
    shortDescription: 'A garden of fountains, lotus pools and marble elephants, laid out for the women of the royal court.',
    description: [
      'Saheliyon ki Bari, the garden of the maidens, was laid out in the 18th century for the women of the royal court.',
      'Visitors come to see its fountains, lotus pool and marble elephants.',
    ],
  },
  {
    name: 'Jagdish Temple',
    kind: 'Temple',
    shortDescription: 'A 17th-century temple to Vishnu near the City Palace, known for its carved stonework.',
    description: [
      'Jagdish Temple is dedicated to Vishnu and stands a short way from the City Palace. It was built in 1651 under Maharana Jagat Singh I.',
      'It is known for the carved stonework on its walls and pillars. It is an active place of worship, so dress and behave respectfully.',
    ],
  },
  {
    name: 'Bagore ki Haveli',
    kind: 'Museum',
    shortDescription: 'An 18th-century mansion at Gangaur Ghat, now a museum known for its evening folk dance and music show.',
    description: [
      'Bagore ki Haveli is an 18th-century mansion at Gangaur Ghat on Lake Pichola. It is now a museum with rooms and objects from royal household life.',
      'It is also known for an evening show of Rajasthani folk dance and music.',
    ],
  },
];

export async function seedAttractions(log = () => {}) {
  const city = await City.findOne({ slug: 'udaipur' }).select('state').lean();
  if (!city) throw new Error('Add the city "Udaipur" first');
  const admin = await Admin.findOne({ role: 'master' }).lean();
  for (const a of UDAIPUR) {
    if (await SeoAttraction.exists({ city: city._id, name: a.name })) { log(`kept     ${a.name} (already there)`); continue; }
    const label = a.name.includes('Udaipur') ? a.name : `${a.name}, Udaipur`;
    await saveEntity('SeoAttraction', null, {
      name: a.name,
      kind: a.kind,
      city: city._id,
      state: city.state,
      status: 'draft',
      shortDescription: a.shortDescription,
      description: a.description.map((p) => `<p>${p}</p>`).join(''),
      seo: {
        title: `${label} — Visitor Guide`,
        metaDescription: `${a.shortDescription} Plan your visit with this guide.`.slice(0, 160),
        primaryKeyword: `${a.name} Udaipur`.toLowerCase(),
      },
    }, admin, 'Starter content');
    log(`created  ${a.name}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { connectDB } = await import('../config/db.js');
  await connectDB();
  await seedAttractions(console.log);
  await mongoose.disconnect();
}
