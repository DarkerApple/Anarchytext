-- The Storage API needs to "see" a file before it can delete it.
-- Users can list only their own folder; everyone still reads images via public URLs.
create policy "see own media" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
