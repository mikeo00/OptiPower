import { createContext, useContext } from 'react';

export const FacilityContext = createContext({ facilityId: 'all', setFacilityId: () => {} });

export function useFacilitySelection() {
  return useContext(FacilityContext);
}
