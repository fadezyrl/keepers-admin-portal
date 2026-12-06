/**
 * Keepers Adventure Academy — Volume 01 curriculum.
 * Source of truth: Keepers_Adventure_Academy_Beginner_Illustrated.pdf
 * Educational wording preserved from the official manual; not rewritten.
 */

const MANUAL = {
  slug: 'off-road-essentials-vol-01',
  title: 'Off-Road Essentials',
  subtitle: 'Off-Road & Outdoor Education Manual',
  volumeLabel: 'Vol. 01',
  tagline: 'Learn together. Explore together.',
  brandName: 'Keepers Adventure Academy',
  publisher: 'Keepers Adventures 4x4',
  editionNote: 'Community edition • A WhatsApp learning series • English',
  coverPage: 1,
  welcomePage: 2,
  checklistPage: 13,
  pdfFilename: 'Keepers_Adventure_Academy_Beginner_Illustrated.pdf',
  disclaimer:
    'This handbook is a starting point for sharing knowledge, not a qualification or a substitute for supervised practical training. Everyone can contribute, regardless of experience. Share one chapter at a time in WhatsApp and invite questions.',
  vehicleGuidance:
    "Use your exact Jeep owner's manual and equipment instructions for model-specific procedures. The diagrams are simplified learning illustrations, not engineering drawings.",
  furtherLearningNote:
    'These are suggested reference resources; this edition has not been independently reviewed or live-verified by a certified instructor.',
  checklist: {
    title: 'Adventure-ready checklist',
    items: [
      {
        heading: 'Vehicle',
        body: 'Fuel, tyres and spare, brakes, fluids, battery, wheel fasteners, rated recovery points.',
      },
      {
        heading: 'Equipment',
        body: 'Compressor, gauge, shovel, traction boards, compatible rated recovery gear, gloves, first aid kit, torch, water and food.',
      },
      {
        heading: 'Navigation',
        body: 'Offline maps, charged phone, backup power, radio, route and exit pins, weather and access checks.',
      },
      {
        heading: 'Community',
        body: 'Briefing, seat belts, convoy spacing, buddy system, emergency contacts and a plan for returning safely.',
      },
    ],
    resources: [
      { label: "Jeep owner's manuals", url: 'https://mopar.com' },
      { label: 'Leave No Trace principles', url: 'https://lnt.org' },
      { label: 'UAE government emergency information', url: 'https://u.ae' },
      { label: 'UAE weather and warnings', url: 'https://ncm.gov.ae' },
    ],
    closing: "DON'T BE SHY. ASK, SHARE & LEARN!",
  },
};

const LESSONS = [
  {
    lessonNumber: 1,
    slug: 'tyre-pressure',
    title: 'Tyre pressure',
    subtitle: 'Traction starts at the ground.',
    pageNumber: 3,
    sections: [
      {
        heading: 'What changes?',
        body: 'Lower pressure can lengthen the tyre footprint and improve flotation on soft sand. Excessively low pressure increases heat, sidewall damage and the chance of unseating a bead.',
      },
      {
        heading: 'Choose for the terrain',
        body: 'Sand often benefits from lower pressure; rocks may need a moderate reduction for compliance. Gravel and road pressures depend on load, tyre construction and speed. There is no universal PSI for every Jeep.',
      },
      {
        heading: 'Build the habit',
        body: 'Use a reliable gauge and compressor. Adjust gradually with experienced guidance, drive slowly when aired down, avoid sharp turns and reinflate to the appropriate road pressure before returning to pavement.',
      },
    ],
    illustrationNotes: [
      'Higher pressure — shorter contact patch',
      'Lower pressure / longer footprint — longer contact with ground',
    ],
    discussionPrompt:
      'What tyres, vehicle weight and pressure work for your Jeep, and on which terrain?',
  },
  {
    lessonNumber: 2,
    slug: 'understanding-4wd',
    title: 'Understanding 4WD',
    subtitle: 'Know the controls before the trail.',
    pageNumber: 4,
    sections: [
      {
        heading: '2H / 4H',
        body: 'Where fitted, 2H drives two wheels for normal roads. Part-time 4H connects front and rear drivetrains for loose surfaces; avoid using it on dry high-grip pavement. Full-time or automatic 4WD modes differ.',
      },
      {
        heading: '4L',
        body: 'Low range multiplies torque and provides slower, more controlled movement on steep or rocky terrain. It is not a substitute for traction or braking judgment.',
      },
      {
        heading: 'Know your model',
        body: "Some Jeeps, including certain full-time systems, do not have 2H. Shift according to the exact owner's manual; do not force the lever. Use the recommended mode for your terrain.",
      },
    ],
    illustrationNotes: [
      '2H — Normal roads* (HIGH)',
      '4H — Loose surfaces* (HIGH)',
      '4L — Slow technical terrain (LOW)',
      '*Part-time systems; check your Jeep manual.',
    ],
    discussionPrompt:
      'Which transfer case does your Jeep have, and what modes are available?',
  },
  {
    lessonNumber: 3,
    slug: 'differential-locks',
    title: 'Differential locks',
    subtitle: 'Understand where traction goes.',
    pageNumber: 5,
    sections: [
      {
        heading: 'Open differential',
        body: 'Allows left and right wheels to rotate at different speeds when turning. Available drive torque can be limited by the wheel with less grip.',
      },
      {
        heading: 'Locked differential',
        body: 'Connects both axle shafts so the wheels rotate together. This can help when one wheel loses grip, but it reduces turning freedom and increases drivetrain stress.',
      },
      {
        heading: 'Use thoughtfully',
        body: "Use lockers only in suitable loose or technical terrain and within the vehicle's operating limits. Disengage when no longer needed, especially before tight turns or high-grip surfaces. Follow the manual.",
      },
    ],
    illustrationNotes: [
      'Open / normal operation — wheels can turn at different speeds',
      'Locked axle — wheels turn together',
    ],
    discussionPrompt:
      'When have you found a rear locker helpful, and when was it unnecessary?',
  },
  {
    lessonNumber: 4,
    slug: 'recovery-equipment',
    title: 'Recovery equipment',
    subtitle: 'Carry the right tools and understand their purpose.',
    pageNumber: 6,
    sections: [
      {
        heading: 'Essential kit',
        body: 'Rated recovery points, compatible rated shackles and recovery rope or strap, shovel, traction boards, gloves, gauge, compressor and first aid kit.',
      },
      {
        heading: 'Know the difference',
        body: 'A kinetic rope stretches for a controlled dynamic recovery; a winch line is used for controlled pulling. They are not interchangeable. A tow ball is not a recovery point.',
      },
      {
        heading: 'Team approach',
        body: 'Assess the situation first; digging and traction boards may be enough. Let trained members manage loaded recoveries. Keep bystanders outside the recovery area and never step over a loaded line. Follow equipment ratings and manufacturer instructions.',
      },
    ],
    illustrationNotes: [
      '1 Assess → 2 Select rated gear → 3 Clear the area',
      'Shovel, traction boards, rated rope, shackle, compressor, pressure gauge',
    ],
    discussionPrompt:
      'What recovery equipment do you carry, and do you know its rating?',
  },
  {
    lessonNumber: 5,
    slug: 'reading-dunes',
    title: 'Reading dunes',
    subtitle: 'Observe the shape before choosing a route.',
    pageNumber: 7,
    sections: [
      {
        heading: 'Windward and slip face',
        body: 'Wind can form a gentler windward slope and a steep, loose slip face. The shape changes with weather; tracks are not proof of a safe route.',
      },
      {
        heading: 'Visibility',
        body: 'A crest can hide a drop, another vehicle or a soft pocket. Slow down before blind terrain and do not launch over a crest. Follow a scouted route with adequate spacing.',
      },
      {
        heading: 'Smooth control',
        body: 'Use progressive steering and throttle. Avoid unnecessary wheelspin and steep side slopes. If a line is uncertain, stop in a safe place and ask your guide for an alternative.',
      },
    ],
    illustrationNotes: [
      'Windward slope, crest, slip face',
      'Slow down before a crest you cannot see beyond.',
    ],
    discussionPrompt:
      'What clues help you recognise soft sand or a hidden drop?',
  },
  {
    lessonNumber: 6,
    slug: 'vehicle-angles',
    title: 'Vehicle angles',
    subtitle: 'Know what can touch the ground.',
    pageNumber: 8,
    sections: [
      {
        heading: 'Approach angle',
        body: 'The steepest geometric entry angle before the front overhang contacts the ground.',
      },
      {
        heading: 'Breakover angle',
        body: 'The geometric crest clearance between the axles; long wheelbases and low underbody components can reduce clearance.',
      },
      {
        heading: 'Departure angle',
        body: 'The geometric exit angle before the rear overhang contacts the ground. Accessories, load and suspension movement change real clearance. Use a spotter and never treat published angles as guaranteed limits.',
      },
    ],
    illustrationNotes: [
      'Approach — front bumper',
      'Breakover — underbody',
      'Departure — rear bumper',
    ],
    discussionPrompt:
      "Which modification changed your Jeep's clearance the most?",
  },
  {
    lessonNumber: 7,
    slug: 'rock-crawling',
    title: 'Rock crawling',
    subtitle: 'Precision matters more than speed.',
    pageNumber: 9,
    sections: [
      {
        heading: 'Plan the line',
        body: 'Inspect the obstacle from a safe position. Identify tyre placement, underbody clearance, loose rocks and a safe alternative.',
      },
      {
        heading: 'Control the vehicle',
        body: 'Use an appropriate low range when available, smooth inputs and a pace that allows you to stop. Avoid bouncing or forcing the vehicle over an obstacle.',
      },
      {
        heading: 'Work with a spotter',
        body: 'Agree on hand signals, use one designated spotter and stop if you lose sight or communication. Keep people out of the vehicle path and away from pinch points.',
      },
    ],
    illustrationNotes: [
      '1. Inspect — Look before driving',
      '2. Choose a line — Slow and controlled',
      '3. Use a spotter — Stop if contact is lost (STOP / GO)',
    ],
    discussionPrompt:
      'What hand signals should our convoy agree on before a technical section?',
  },
  {
    lessonNumber: 8,
    slug: 'navigation-and-scouting',
    title: 'Navigation and scouting',
    subtitle: 'A good adventure begins with a good plan.',
    pageNumber: 10,
    sections: [
      {
        heading: 'Read the map',
        body: 'Contour lines join points of equal elevation. Close lines generally mean steeper slopes; widely spaced lines suggest gentler terrain. Satellite imagery may be outdated.',
      },
      {
        heading: 'Prepare offline',
        body: 'Download maps, save entry and exit pins, record the route and carry backup power. Share the itinerary and expected return time.',
      },
      {
        heading: 'Scout responsibly',
        body: 'Verify access, weather, terrain and turnaround options. Do not enter restricted land or assume a mapped trail is legal. Avoid wadis during rain or flood alerts, including rain upstream.',
      },
    ],
    illustrationNotes: [
      'Contour lines: closer spacing = steeper slope',
      'Wide contour spacing — gentler slope; close spacing — steeper slope',
    ],
    discussionPrompt:
      'Which offline navigation app or GPS feature has helped you most?',
  },
  {
    lessonNumber: 9,
    slug: 'suspension-and-maintenance',
    title: 'Suspension and maintenance',
    subtitle: 'Understand how your Jeep moves.',
    pageNumber: 11,
    sections: [
      {
        heading: 'Articulation',
        body: 'Suspension travel lets wheels move relative to the body and helps maintain contact on uneven terrain. More lift does not automatically mean more usable travel or stability.',
      },
      {
        heading: 'Shocks and tyres',
        body: 'Shocks control suspension movement. Adjust only within manufacturer guidance; tyre pressure, load and terrain also affect ride. A higher centre of gravity can reduce stability.',
      },
      {
        heading: 'Before and after',
        body: 'Check tyres, wheel fasteners, fluid levels, leaks, steering, brakes and recovery points. Monitor warning lights and temperatures; stop safely and investigate overheating or oil-pressure warnings.',
      },
    ],
    illustrationNotes: [
      '1 Inspect → 2 Monitor → 3 Maintain',
      'Level ground — both tyres supported; uneven ground — suspension allows travel',
    ],
    discussionPrompt:
      'What suspension setup do you run, and what difference have you noticed?',
  },
  {
    lessonNumber: 10,
    slug: 'nature-camping-and-teamwork',
    title: 'Nature, camping and teamwork',
    subtitle: 'Leave the place better than you found it.',
    pageNumber: 12,
    sections: [
      {
        heading: 'Respect the outdoors',
        body: 'Use permitted tracks and campsites, pack out rubbish, avoid disturbing wildlife and vegetation, and keep vehicles out of the sea and sensitive habitats.',
      },
      {
        heading: 'Camp thoughtfully',
        body: 'Choose stable ground above high tide, away from flood channels. Use fires only where allowed, extinguish fully and never use fuel-burning stoves inside tents. Supervise children near water.',
      },
      {
        heading: 'Look after each other',
        body: 'Use seat belts, maintain convoy spacing, carry water, first aid, radio and emergency contacts. Never pressure anyone into an obstacle. For UAE emergencies: police 999, ambulance 998, fire 997.',
      },
    ],
    illustrationNotes: [
      '1 Plan → 2 Respect → 3 Leave no trace',
      'Camp thoughtfully, respect wildlife, leave no trace',
    ],
    discussionPrompt:
      'What small habit could make our next adventure better for everyone?',
  },
];

module.exports = {
  MANUAL,
  LESSONS,
  LESSON_COUNT: LESSONS.length,
};
