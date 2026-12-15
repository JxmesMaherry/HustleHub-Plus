'use strict';

const { createHash, createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const mongoose = require('mongoose');
const User = require('./models/User');
const Gig = require('./models/Gig');
const { hashPassword, verifyPassword } = require('./utils/password');

const DEMO_DATABASE = 'hustlehub_demo';
const DEMO_URI = `mongodb://mongo:27017/${DEMO_DATABASE}?replicaSet=rs0`;

const demoUsers = [
  { role: 'client', fullName: 'Jamie Demo', email: 'client@hustlehub.test' },
  { role: 'freelancer', fullName: 'Alex Demo', email: 'freelancer@hustlehub.test' },
  { role: 'admin', fullName: 'Morgan Demo', email: 'admin@hustlehub.test' }
];

const demoGigs = [
  {
    title: 'Landing page accessibility review',
    description: 'Get a review of keyboard navigation, form labels and colour contrast, with a prioritised list of fixes.',
    category: 'Web Development',
    price: 620
  },
  {
    title: 'Logo and colour palette consultation',
    description: 'Review your existing logo and receive a colour palette with practical guidance for web and print.',
    category: 'Graphic Design',
    price: 450
  },
  {
    title: 'About page copy edit',
    description: 'Get a copy edit for your About page, including clearer wording, tighter structure and notes on tone.',
    category: 'Writing',
    price: 350
  }
];

// Stable fixture IDs let the database distinguish demo records from user-created ones.
function demoId(label) {
  const hex = createHash('sha256').update(`hustlehub-demo:${label}`).digest('hex');
  return new mongoose.Types.ObjectId(hex.slice(0, 24));
}

// Supplied through stdin inside the demo API container, separate from the app routes.
async function seed() {
  if (process.env.HUSTLEHUB_DEMO !== 'true' || process.env.MONGO_URI !== DEMO_URI) {
    throw new Error('Expected the isolated HustleHub+ demo database.');
  }
  const seedKey = readFileSync('/app/certs/demo-account-seed', 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(seedKey)) {
    throw new Error('Invalid demo account seed.');
  }
  const credentials = demoUsers.map((user) => {
    const digest = createHmac('sha256', seedKey).update(user.email).digest('hex');
    return { ...user, password: `Demo-${digest.slice(0, 24)}1!` };
  });
  const freelancer = demoId('user:freelancer');

  await mongoose.connect(DEMO_URI, { serverSelectionTimeoutMS: 15000 });
  await Promise.all([User.init(), Gig.init()]);
  await mongoose.connection.transaction(async (session) => {
    for (const { role, fullName, email, password } of credentials) {
      const _id = demoId(`user:${role}`);
      const existing = await User.findById(_id).select('+passwordHash').session(session);
      if (existing) {
        if (existing.email !== email || existing.role !== role ||
            !await verifyPassword(password, existing.passwordHash)) {
          throw new Error('An existing demo account no longer matches its fixture.');
        }
      } else {
        const passwordHash = await hashPassword(password);
        await User.create([{ _id, fullName, email, passwordHash, role }], { session });
      }
    }

    for (const gig of demoGigs) {
      const _id = demoId(`gig:${gig.title}`);
      const existing = await Gig.findById(_id).session(session);
      if (existing && !existing.freelancer.equals(freelancer)) {
        throw new Error('A sample gig already has a different owner.');
      }
      if (!existing) {
        await Gig.create([{ ...gig, _id, freelancer }], { session });
      }
    }
  });

  console.log('Local demo sign-ins');
  for (const { role, email, password } of credentials) {
    console.log(`  ${role.padEnd(10)} ${email.padEnd(26)} ${password}`);
  }
}

seed().catch(() => {
  console.error('Demo seeding failed. Check that you are using the demo stack and its original private volume.');
  process.exitCode = 1;
}).finally(async () => {
  await mongoose.disconnect();
});
