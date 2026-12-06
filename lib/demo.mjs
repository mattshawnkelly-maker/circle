/**
 * Optional demo data — an entirely invented family (the "Sample" household
 * and their circle). Phone numbers are fictional 555-01xx numbers, emails are
 * example.com, the town is Springfield. Loaded only when you press "Load demo
 * data" (or run `npm run demo`); every record is tagged provenance.demo and
 * "Remove demo data" deletes them all.
 */
export const DEMO = {
  people: [
    // The household
    { key: 'wren', name: 'Wren Sample', tier: 'inner', isFamily: true, identity: { birthday: '1984-06-02', location: 'Springfield', company: 'Springfield Library', title: 'Branch manager' }, phones: [{ value: '555-0101', label: 'mobile', primary: true }], emails: [{ value: 'wren.sample@example.com', label: 'personal', primary: true }], addresses: [{ value: '12 Maple Court\nSpringfield', label: 'home', primary: true }], hobbies: ['grilling', 'golf'], tags: ['household'] },
    { key: 'juniper', name: 'Juniper Sample', tier: 'inner', isFamily: true, identity: { birthday: '1986-11-20', anniversary: '2010-05-15', location: 'Springfield' }, phones: [{ value: '555-0102', label: 'mobile', primary: true }], emails: [{ value: 'juniper.sample@example.com', label: 'personal', primary: true }], hobbies: ['running', 'gardening'], tags: ['household'] },
    { key: 'tamsin', name: 'Tamsin Sample', tier: 'inner', isFamily: true, identity: { birthday: '2014-03-09' }, hobbies: ['soccer', 'drawing'], tags: ['household', 'soccer'] },
    { key: 'oakley', name: 'Oakley Sample', tier: 'inner', isFamily: true, identity: { birthday: '2016-12-01' }, hobbies: ['baseball', 'legos'], tags: ['household', 'baseball'] },
    // Extended family
    { key: 'rosalind', name: 'Rosalind Sample', tier: 'close', isFamily: true, identity: { birthday: '1956-02-14', location: 'Shelbyville' }, phones: [{ value: '555-0103', label: 'home', primary: true }], hobbies: ['quilting'], notes: 'Grandma Roz. Sunday dinners.' },
    { key: 'everett', name: 'Everett Sample', tier: 'close', isFamily: true, identity: { birthday: '1953-08-30', location: 'Shelbyville' }, hobbies: ['fishing', 'woodworking'] },
    { key: 'clement', name: 'Clement Sample', tier: 'close', isFamily: true, identity: { birthday: '1988-04-22', location: 'Capital City' }, phones: [{ value: '555-0104', label: 'mobile', primary: true }], notes: "Wren's younger brother." },
    // Friends, teammates, neighbors
    { key: 'pat', name: 'Pat Example', tier: 'active', phones: [{ value: '555-0107', label: 'mobile', primary: true }], emails: [{ value: 'pat.example@example.com', label: 'personal', primary: true }], addresses: [{ value: '1 Example Lane\nSpringfield', label: 'home', primary: true }], tags: ['neighbors', 'soccer'] },
    { key: 'morgan', name: 'Morgan Example', tier: 'active', identity: { birthday: '2014-07-30' }, hobbies: ['soccer'], tags: ['soccer'] },
    { key: 'dakota', name: 'Dakota Placeholder', tier: 'active', identity: { birthday: '2016-10-05' }, hobbies: ['baseball'], tags: ['baseball'] },
    { key: 'harper', name: 'Harper Placeholder', tier: 'periphery', phones: [{ value: '555-0109', label: 'mobile', primary: true }], tags: ['baseball'], notes: "Dakota's mom. Runs the team snack schedule." },
    { key: 'sage', name: 'Sage Demo', tier: 'close', identity: { birthday: '1985-01-11' }, hobbies: ['hiking'], tags: ['book-club'] },
    { key: 'quinn', name: 'Quinn Placeholder', tier: 'close', facet: 'professional', identity: { company: 'Example Co', title: 'Engineer' }, emails: [{ value: 'quinn@example.com', label: 'work', primary: true }] },
  ],
  edges: [
    ['wren', 'spouse-of', 'juniper'],
    ['wren', 'parent-of', 'tamsin'], ['juniper', 'parent-of', 'tamsin'],
    ['wren', 'parent-of', 'oakley'], ['juniper', 'parent-of', 'oakley'],
    ['tamsin', 'sibling-of', 'oakley'],
    ['rosalind', 'spouse-of', 'everett'],
    ['rosalind', 'parent-of', 'wren'], ['everett', 'parent-of', 'wren'],
    ['rosalind', 'parent-of', 'clement'], ['everett', 'parent-of', 'clement'],
    ['wren', 'sibling-of', 'clement'],
    ['clement', 'aunt-uncle-of', 'tamsin'], ['clement', 'aunt-uncle-of', 'oakley'],
    ['pat', 'parent-of', 'morgan'],
    ['tamsin', 'teammate-of', 'morgan'],
    ['harper', 'parent-of', 'dakota'],
    ['oakley', 'teammate-of', 'dakota'],
    ['juniper', 'friend-of', 'sage'],
    ['wren', 'friend-of', 'pat'],
    ['wren', 'colleague-of', 'quinn'],
  ],
};
