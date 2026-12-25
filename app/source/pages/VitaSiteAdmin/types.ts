export type Sponsor = {
  id: string;
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  active: boolean;
};

export type Site = {
  id: string;
  sponsorId: string;
  name: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  appointmentCapacity: number;
  concurrentCapacity: number;
  active: boolean;
};

export type Certification = {
  id: string;
  volunteerUserId: string;
  level: string;
  certificationNumber: string;
  issuedAt: string;
  expiresAt: string;
  verificationStatus: string;
  verifiedByUserId: string | null;
  verifiedAt: string | null;
};

export type Assignment = {
  id: string;
  siteId: string;
  volunteerUserId: string;
  role: string;
  status: string;
  effectiveStatus: string;
  startsAt: string;
  endsAt: string | null;
  weeklyCapacityHours: number;
};

export type SiteHour = {
  id: string;
  siteId: string;
  weekday: number;
  openTime: string | null;
  closeTime: string | null;
  closed: boolean;
};

export type Volunteer = {
  id: string;
  username: string;
  role: string;
  active: boolean;
};

export type OperationsData = {
  sponsors: Sponsor[];
  sites: Site[];
  certifications: Certification[];
  assignments: Assignment[];
  hours: SiteHour[];
  volunteers: Volunteer[];
};
