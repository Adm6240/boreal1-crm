UPDATE app_users SET consultant_name=NULL WHERE role='technical-director' AND consultant_name IS NOT NULL;
