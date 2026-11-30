-- Pasta pública para os escudos dos times (o coletor copia os escudos para cá).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('escudos', 'escudos', true, 1048576, array['image/png','image/svg+xml'])
on conflict (id) do update set public = true;
