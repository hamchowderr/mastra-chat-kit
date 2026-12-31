/**
 * The content behind KNOWLEDGE_TEST_DATA (lib/knowledge-test-data.ts): the knowledge of a
 * made-up online bike shop. A topic is a top page with pages under it; `loose` pages have
 * none. `(path)` in a body becomes a link to that page.
 */

/** Who wrote a page or opened it: a kit agent's id, or `person`. */
export type TestAgent = 'chat' | 'code' | 'research' | 'review' | 'writer';
export type TestWriter = TestAgent | 'person';

/** key, name, writer, body, and hours since each agent last opened it with how many opens. */
export type TestPage = {
  key: string;
  name: string;
  by: TestWriter;
  body: string;
  opens?: Partial<Record<TestAgent, [hoursAgo: number, count: number]>>;
  note?: [by: TestWriter, text: string];
};
export type TestTopic = { key: string; name: string; description: string; pages: TestPage[] };

export const TEST_TOPICS: TestTopic[] = [
  {
    key: 'customers',
    name: 'Customers',
    description: 'Who buys from the shop and what they ask for.',
    pages: [
      {
        key: 'commuters',
        name: 'Commuters',
        by: 'research',
        body: 'Commuters ride daily and ask about lights, locks and mudguards first. See (products/locks).',
        opens: { chat: [2, 14], research: [30, 6], writer: [60, 3] },
        note: ['chat', 'Three commuters asked for reflective tyres this week.'],
      },
      {
        key: 'families',
        name: 'Families',
        by: 'research',
        body: 'Families buy a child seat or trailer with the bike. Sizes are in (products/kids-bikes).',
        opens: { chat: [20, 5], research: [200, 2] },
      },
      {
        key: 'club-riders',
        name: 'Club riders',
        by: 'chat',
        body: 'Club riders order parts in bulk and expect the discount in (finance/discounts).',
        opens: { chat: [90, 3] },
      },
      {
        key: 'common-questions',
        name: 'Common questions',
        by: 'chat',
        body: 'Most asked: delivery time (shipping/delivery-times), returns (orders/returns), bike size (products/size-guide).',
        opens: { chat: [1, 31], writer: [26, 8] },
        note: ['person', 'Please keep the answers under three sentences.'],
      },
      {
        key: 'complaints',
        name: 'Complaints',
        by: 'chat',
        body: 'Say sorry, name the order, offer one fix. Damage in transit goes to (shipping/damaged-parcels).',
        opens: { chat: [7, 9] },
      },
      {
        key: 'reviews',
        name: 'Reviews',
        by: 'writer',
        body: 'Reviews praise the packing and complain about slow replies on Mondays.',
        opens: { writer: [50, 4], research: [400, 1] },
      },
    ],
  },
  {
    key: 'orders',
    name: 'Orders',
    description: 'What happens between checkout and the parcel leaving.',
    pages: [
      {
        key: 'returns',
        name: 'Returns',
        by: 'person',
        body: 'Unused items can come back within 30 days. Refunds follow (orders/refunds).',
        opens: { chat: [3, 26], writer: [100, 2], review: [30, 3] },
        note: ['chat', 'A bike that was ridden counts as used.'],
      },
      {
        key: 'refunds',
        name: 'Refunds',
        by: 'chat',
        body: 'Refunds go to the card used at checkout. Amounts over 500 need a person to approve them.',
        opens: { chat: [5, 18], review: [6, 5] },
      },
      {
        key: 'order-changes',
        name: 'Order changes',
        by: 'chat',
        body: 'An order can change until it is packed. After that it is a return: (orders/returns).',
        opens: { chat: [28, 7], code: [26, 4] },
      },
      {
        key: 'cancelled-orders',
        name: 'Cancelled orders',
        by: 'chat',
        body: 'Cancel before packing and the refund starts the same day. See (orders/refunds).',
        opens: { chat: [130, 2], code: [50, 3] },
      },
      {
        key: 'gift-orders',
        name: 'Gift orders',
        by: 'writer',
        body: 'Gift orders ship without prices and with the card text the buyer wrote.',
        opens: { chat: [500, 1], writer: [420, 1] },
      },
      {
        key: 'business-orders',
        name: 'Business orders',
        by: 'research',
        body: 'Companies pay by invoice: (finance/invoices). They often order five or more bikes.',
        opens: { research: [75, 3] },
      },
    ],
  },
  {
    key: 'products',
    name: 'Products',
    description: 'What the shop sells.',
    pages: [
      {
        key: 'size-guide',
        name: 'Size guide',
        by: 'person',
        body: 'Measure the inside leg, then read the frame size from the table.',
        opens: { chat: [4, 22], writer: [31, 5], code: [90, 2] },
      },
      {
        key: 'city-bikes',
        name: 'City bikes',
        by: 'writer',
        body: 'Upright bikes with a chain guard and a rack. Popular with (customers/commuters).',
        opens: { chat: [22, 6], writer: [3, 12] },
      },
      {
        key: 'e-bikes',
        name: 'E-bikes',
        by: 'research',
        body: 'The battery is sent as dangerous goods, see (shipping/batteries). Range is 60 to 90 km.',
        opens: { chat: [9, 11], research: [5, 15], writer: [28, 4] },
        note: ['research', 'The spring model has a removable battery.'],
      },
      {
        key: 'kids-bikes',
        name: 'Kids bikes',
        by: 'writer',
        body: 'Sizes go by height, not by age. The size table is in (products/size-guide).',
        opens: { chat: [160, 2], writer: [75, 3] },
      },
      {
        key: 'locks',
        name: 'Locks',
        by: 'research',
        body: 'Insurers ask for a lock with a security rating of 10 or more.',
        opens: { chat: [40, 4], research: [140, 2] },
      },
      {
        key: 'spare-parts',
        name: 'Spare parts',
        by: 'chat',
        body: 'Parts are kept for eight years after a model ends.',
        opens: { chat: [300, 2] },
      },
      {
        key: 'recalls',
        name: 'Recalls',
        by: 'person',
        body: 'One open recall: the 2024 front rack. Tell every buyer who asks about racks.',
        opens: { chat: [55, 3] },
      },
    ],
  },
  {
    key: 'shipping',
    name: 'Shipping',
    description: 'How orders reach the customer.',
    pages: [
      {
        key: 'delivery-times',
        name: 'Delivery times',
        by: 'chat',
        body: 'Accessories take 2 days. Bikes take 5 days, because they are built first.',
        opens: { chat: [1, 28], writer: [170, 1], code: [8, 6] },
      },
      {
        key: 'batteries',
        name: 'Shipping batteries',
        by: 'research',
        body: 'Batteries go by road only and need their own label.',
        opens: { research: [6, 9], chat: [80, 2] },
      },
      {
        key: 'damaged-parcels',
        name: 'Damaged parcels',
        by: 'chat',
        body: 'Ask for two photos within 7 days, then send a new item. Log it in (customers/complaints).',
        opens: { chat: [12, 8] },
      },
      {
        key: 'abroad',
        name: 'Shipping abroad',
        by: 'research',
        body: 'Bikes ship within the country only. Accessories ship to the neighbouring countries.',
        opens: { research: [26, 4], chat: [250, 2] },
      },
      {
        key: 'pickup',
        name: 'Store pickup',
        by: 'person',
        body: 'Orders are kept for 14 days at the counter.',
        opens: { chat: [70, 3] },
      },
    ],
  },
  {
    key: 'marketing',
    name: 'Marketing',
    description: 'How the shop talks about itself.',
    pages: [
      {
        key: 'tone-of-voice',
        name: 'Tone of voice',
        by: 'person',
        body: 'Friendly and short. No slang, no exclamation marks.',
        opens: { writer: [1, 34], chat: [110, 2], review: [9, 6] },
      },
      {
        key: 'newsletter',
        name: 'Newsletter',
        by: 'writer',
        body: 'Goes out on the first Tuesday. One product, one tip. Follow (marketing/tone-of-voice).',
        opens: { writer: [4, 16], review: [12, 4] },
      },
      {
        key: 'spring-campaign',
        name: 'Spring campaign',
        by: 'writer',
        body: 'The campaign is about (products/e-bikes) and starts in March.',
        opens: { writer: [8, 13], research: [32, 3] },
        note: ['person', 'Use photos from our own shop.'],
      },
      {
        key: 'product-texts',
        name: 'Product texts',
        by: 'writer',
        body: 'Start with who the bike is for, then size, then weight. Example: (products/city-bikes).',
        opens: { writer: [21, 11] },
      },
      {
        key: 'competitors',
        name: 'Other shops',
        by: 'research',
        body: 'Other shops nearby deliver bikes in 7 to 10 days. Ours are in (shipping/delivery-times).',
        opens: { research: [3, 10], writer: [190, 2] },
      },
    ],
  },
  {
    key: 'finance',
    name: 'Finance',
    description: 'Prices, invoices and discounts.',
    pages: [
      {
        key: 'discounts',
        name: 'Discounts',
        by: 'person',
        body: 'Clubs get 10%. Discounts do not add up.',
        opens: { chat: [15, 7], review: [20, 3] },
      },
      {
        key: 'invoices',
        name: 'Invoices',
        by: 'chat',
        body: 'Invoices are due in 30 days. A reminder goes out after 35.',
        opens: { chat: [180, 2], research: [360, 1] },
      },
      {
        key: 'price-changes',
        name: 'Price changes',
        by: 'research',
        body: 'Prices are checked every quarter against (marketing/competitors).',
        opens: { research: [100, 4] },
      },
      {
        key: 'gift-cards',
        name: 'Gift cards',
        by: 'chat',
        body: 'Gift cards are valid for three years and cannot be paid out.',
        opens: { chat: [340, 1] },
      },
    ],
  },
  {
    // Nobody has opened anything here, so the map can show an unused topic.
    key: 'workshop',
    name: 'Workshop',
    description: 'Repairs and services.',
    pages: [
      {
        key: 'service-prices',
        name: 'Service prices',
        by: 'person',
        body: 'Small service, large service and wheel truing have fixed prices.',
      },
      {
        key: 'repair-times',
        name: 'Repair times',
        by: 'person',
        body: 'Repairs take three days. In spring they take a week.',
      },
      {
        key: 'warranty-repairs',
        name: 'Warranty repairs',
        by: 'chat',
        body: 'Frames have five years of warranty, parts two. Parts are in (products/spare-parts).',
      },
      {
        key: 'loan-bikes',
        name: 'Loan bikes',
        by: 'person',
        body: 'Two loan bikes are free of charge during a repair.',
      },
    ],
  },
];

export const TEST_LOOSE_PAGES: TestPage[] = [
  {
    key: 'opening-hours',
    name: 'Opening hours',
    by: 'person',
    body: 'Monday to Saturday from 9 to 6.',
    opens: { chat: [6, 12] },
  },
  {
    key: 'bike-lane-news',
    name: 'Bike lane news',
    by: 'research',
    body: 'The city opens a new bike lane past the shop in summer.',
    opens: { research: [48, 2] },
  },
  {
    key: 'supplier-call',
    name: 'Supplier call',
    by: 'chat',
    body: 'The supplier can deliver more (products/e-bikes) from May.',
    opens: { chat: [240, 1] },
  },
];
