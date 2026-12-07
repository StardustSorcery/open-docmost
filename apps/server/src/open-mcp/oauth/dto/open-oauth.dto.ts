import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { McpScope } from '../../open-mcp.interfaces';

export class RegisterClientDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  redirect_uris?: string[];

  @IsOptional()
  @IsString()
  client_name?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  grant_types?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  response_types?: string[];

  @IsOptional()
  @IsString()
  token_endpoint_auth_method?: string;

  @IsOptional()
  @IsString()
  scope?: string;

  @IsOptional()
  @IsString()
  client_uri?: string;

  @IsOptional()
  @IsString()
  logo_uri?: string;
}

export type RegisterClientInput = {
  redirect_uris?: unknown;
  client_name?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
  token_endpoint_auth_method?: unknown;
  scope?: unknown;
  client_uri?: unknown;
  logo_uri?: unknown;
};

export class AuthorizeInfoDto {
  @IsOptional()
  @IsString()
  response_type?: string;

  @IsOptional()
  @IsString()
  client_id?: string;

  @IsOptional()
  @IsString()
  redirect_uri?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsString()
  code_challenge?: string;

  @IsOptional()
  @IsString()
  code_challenge_method?: string;

  @IsOptional()
  @IsString()
  scope?: string;

  @IsOptional()
  @IsString()
  resource?: string;
}

export class ApproveAuthorizeDto extends AuthorizeInfoDto {
  @IsBoolean()
  approved: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  approvedScopes?: string[];
}

export class TokenRequestDto {
  @IsOptional()
  @IsString()
  grant_type?: string;

  @IsOptional()
  @IsString()
  code?: string;

  @IsOptional()
  @IsString()
  redirect_uri?: string;

  @IsOptional()
  @IsString()
  code_verifier?: string;

  @IsOptional()
  @IsString()
  refresh_token?: string;

  @IsOptional()
  @IsString()
  client_id?: string;

  @IsOptional()
  @IsString()
  client_secret?: string;

  @IsOptional()
  @IsString()
  scope?: string;

  @IsOptional()
  @IsString()
  resource?: string;
}

export type TokenRequestInput = {
  grant_type?: unknown;
  code?: unknown;
  redirect_uri?: unknown;
  code_verifier?: unknown;
  refresh_token?: unknown;
  client_id?: unknown;
  client_secret?: unknown;
  scope?: unknown;
  resource?: unknown;
};

export class RevokeTokenDto {
  @IsOptional()
  @IsString()
  token?: string;

  @IsOptional()
  @IsString()
  token_type_hint?: string;

  @IsOptional()
  @IsString()
  client_id?: string;

  @IsOptional()
  @IsString()
  client_secret?: string;
}

export type RevokeTokenInput = {
  token?: unknown;
  token_type_hint?: unknown;
  client_id?: unknown;
  client_secret?: unknown;
};

export class RevokeGrantDto {
  @IsUUID()
  grantId: string;
}

export interface IOAuthGrantSummary {
  id: string;
  clientName: string;
  redirectUris: string[];
  scopes: McpScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface IOAuthAuthorizeInfoResponse {
  clientName: string;
  redirectUri: string;
  scopes: McpScope[];
  clientCreatedAt: string;
  verified: boolean;
}
