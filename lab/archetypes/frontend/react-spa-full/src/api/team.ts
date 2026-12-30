export interface TeamMember {
  id: string;
  name: string;
  role: string;
}

const teamMembers: TeamMember[] = [
  { id: '1', name: 'Alice Smith', role: 'Engineering' },
  { id: '2', name: 'Bob Jones', role: 'Design' },
  { id: '3', name: 'Carol Reyes', role: 'Product' },
];

// Simulated async data source standing in for a REST client.
export function fetchTeamMembers(): Promise<TeamMember[]> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(teamMembers.map((m) => ({ ...m }))), 25);
  });
}
