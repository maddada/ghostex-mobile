/**
 * Settings › Ghostex in one minute: the tour the phone shows once after its first computer is added
 * (`GhostexTourSheet`), kept here to read again. Its intro is the tour's subtitle.
 */

import { GhostexTourRows } from '../../components/tour/GhostexTour';
import { GhostexTourCopy } from '../../copy/tour';
import { SettingsScreenLayout } from './SettingsControls';

export default function TourPage() {
  return (
    <SettingsScreenLayout intro={GhostexTourCopy.subtitle}>
      <GhostexTourRows />
    </SettingsScreenLayout>
  );
}
