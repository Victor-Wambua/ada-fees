/** Sample sign-ins for the demo. The PINs are shown on the page on purpose: there is nothing here to protect. */
export const DEMO_ACCOUNTS = [
  { username: 'bursar', displayName: 'Grace W.', role: 'bursar', pin: '482913' },
  { username: 'approver', displayName: 'Peter O.', role: 'approver', pin: '735201' },
  { username: 'treasurer', displayName: 'Amina H.', role: 'viewer', pin: '190846' },
] as const;

/** A sample family: two children under one guardian, so the sibling split can be tried. */
export const DEMO_FAMILY = { admission: '1034', phone: '0700000007', siblingAdmission: '1058' } as const;
