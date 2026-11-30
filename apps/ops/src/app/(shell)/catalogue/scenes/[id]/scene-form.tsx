'use client';
// A room scene's form (room-visualiser.md V2): its name, room, place, photo and marked surfaces.
// The surfaces are checked here as core-api checks them before anything is sent, each problem
// naming its surface; a save core-api still refuses comes back to this form, not a new page, so
// what was marked stays on the photo to be fixed.
// In the admin's look (TF-UI-40): kit fields, the refusal in an alert over them.
import { useActionState, useState, type FormEvent } from 'react';
import { CatalogueImages } from '../../../../../components/catalogue-images';
import { Alert } from '../../../../../components/ds';
import { Button, Input, Select } from '../../../../../components/kit';
import { errorText } from '../../../../../lib/messages';
import {
  ROOM_OPTIONS,
  SCENE_NAME,
  surfaceIssues,
  type RoomScene,
  type SceneSurface,
} from '../../../../../lib/visualiser';
import { saveScene } from '../actions';
import { SurfaceEditor } from './surface-editor';

export function SceneForm({ scene, photoUrl }: { scene: RoomScene; photoUrl: string | null }) {
  const [surfaces, setSurfaces] = useState<SceneSurface[]>([...scene.surfaces]);
  const [checked, setChecked] = useState<string[]>([]);
  const [refused, save, pending] = useActionState(saveScene, null);
  const problems = checked.length > 0 ? checked : (refused?.problems ?? []);
  const error = checked.length > 0 ? 'SCENE_INVALID' : refused?.error;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const issues = surfaceIssues(surfaces);
    setChecked(issues);
    // Nothing is sent that core-api would refuse; the marking stays as it is.
    if (issues.length > 0) event.preventDefault();
  };

  return (
    <form
      action={save}
      onSubmit={onSubmit}
      className="flex min-w-0 flex-col gap-4 [&>button]:self-start"
    >
      <input type="hidden" name="id" value={scene.id} />
      {error ? (
        <Alert tone="danger">
          <p>
            <strong>Not saved.</strong> {errorText(error)}
          </p>
          {problems.length > 0 ? (
            <ul className="mt-1 flex list-disc flex-col gap-0.5 ps-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Input
          label="Name"
          name="name"
          required
          minLength={SCENE_NAME.min}
          maxLength={SCENE_NAME.max}
          defaultValue={scene.name}
        />
        <Select
          label="Room"
          name="room"
          required
          options={ROOM_OPTIONS}
          defaultValue={scene.room}
        />
        <Input
          label="Place in the list"
          name="position"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={5}
          defaultValue={String(scene.position)}
        />
      </div>
      <CatalogueImages name="imageId" legend="Room photo" max={1} initial={[scene.imageId]} />
      <SurfaceEditor photoUrl={photoUrl} surfaces={surfaces} onChange={setSurfaces} />
      <Button type="submit" loading={pending}>
        Save scene
      </Button>
    </form>
  );
}
