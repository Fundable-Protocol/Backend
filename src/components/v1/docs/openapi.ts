/**
 * OpenAPI 3.1 specification for the Fundable Backend v1 API.
 *
 * Single source of truth: this object is served verbatim as JSON at
 * `/api/v1/docs/openapi.json`, rendered by the docs UI at `/api/v1/docs`,
 * and validated by `src/__tests__/openapi.docs.test.ts` (structure, every
 * active v1 route documented, all `$ref`s resolvable). When adding or
 * changing a v1 route, update this spec in the same PR — the test fails
 * if a documented route list and this spec drift apart.
 *
 * Note on paths: campaigns/donations/wallets are mounted under `/api/v1`
 * (see routes.api.v1.ts) while distributions are mounted under `/v1`
 * (see routes.v1.ts). Paths below reflect the actual mounts.
 */

const errorResponse = (description: string, code: string, message: string) => ({
    description,
    content: {
        'application/json': {
            schema: { $ref: '#/components/schemas/ErrorResponse' },
            example: { success: false, error: { code, message, details: {} } },
        },
    },
});

const successResponse = (
    description: string,
    schema: Record<string, unknown>,
    example?: unknown
) => ({
    description,
    content: {
        'application/json': {
            schema: {
                type: 'object',
                required: ['success', 'data'],
                properties: {
                    success: { type: 'boolean', const: true },
                    data: schema,
                },
            },
            ...(example !== undefined ? { example: { success: true, data: example } } : {}),
        },
    },
});

const donationListQueryParameters = [
    { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
    {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    },
    { name: 'confirmed', in: 'query', schema: { type: 'boolean' } },
    {
        name: 'sort_by',
        in: 'query',
        schema: {
            type: 'string',
            enum: [
                'created_at',
                'amount',
                'status',
                'confirmed_at',
                'campaign_ref',
                'campaign_title',
                'donor_address',
            ],
            default: 'created_at',
        },
    },
    {
        name: 'sort_order',
        in: 'query',
        schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
    },
    { name: 'from_date', in: 'query', schema: { type: 'string', format: 'date-time' } },
    { name: 'to_date', in: 'query', schema: { type: 'string', format: 'date-time' } },
    {
        name: 'min_amount',
        in: 'query',
        schema: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' },
    },
    {
        name: 'max_amount',
        in: 'query',
        schema: { type: 'string', pattern: '^\\d+(\\.\\d+)?$' },
    },
    { name: 'status', in: 'query', schema: { $ref: '#/components/schemas/DonationStatus' } },
    { name: 'search', in: 'query', schema: { type: 'string', maxLength: 255 } },
];

const donationExample = {
    id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    campaignId: 'campaign-1',
    campaignRef: 'ABC12',
    campaignTitle: 'Clean Water',
    donorId: 'user-1',
    donorAddress: '0x1234567890abcdef1234567890abcdef12345678',
    donorName: 'Ada',
    transactionHash: '0xabc123',
    blockNumber: '12345',
    blockTimestamp: '2026-12-18T00:00:00.000Z',
    gasFee: '0.001',
    amount: '25.50',
    usdAmount: '25.50',
    tokenAddress: '0x1234567890abcdef1234567890abcdef12345678',
    tokenSymbol: 'USDC',
    tokenDecimals: 6,
    status: 'confirmed',
    confirmedAt: '2026-12-18T00:01:00.000Z',
    isAnonymous: false,
    message: null,
    network: 'mainnet',
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:01:00.000Z',
};

const paginatedDonationsExample = {
    data: [donationExample],
    meta: { page: 1, limit: 20, totalRows: 1, totalPages: 1 },
};

const distributionExample = {
    id: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
    userAddress: '0x1234567890abcdef1234567890abcdef12345678',
    transactionHash: null,
    tokenAddress: '0x1234567890abcdef1234567890abcdef12345678',
    tokenSymbol: 'USDC',
    tokenDecimals: 6,
    totalAmount: '1000.00',
    feeAmount: '10.00',
    usdRate: '1.00',
    totalUsdAmount: '1000.00',
    totalRecipients: 50,
    distributionType: 'airdrop',
    chainName: 'Stellar',
    status: 'pending',
    blockNumber: null,
    blockTimestamp: null,
    network: 'mainnet',
    createdAt: '2026-12-18T00:00:00.000Z',
    metadata: null,
};

const bearerAuth = [{ bearerAuth: [] }];

export const openApiSpec = {
    openapi: '3.1.0',
    info: {
        title: 'Fundable Backend API',
        version: '1.0.0',
        description:
            'Fundable Backend v1 API: campaigns, donations, wallets and distributions. ' +
            'Campaigns/donations/wallets live under /api/v1; distributions are mounted under /v1. ' +
            'Authenticated routes expect a JWT in the Authorization: Bearer <token> header.',
    },
    servers: [{ url: '/', description: 'Current host' }],
    tags: [
        { name: 'Campaigns' },
        { name: 'Donations' },
        { name: 'Wallets' },
        { name: 'Distributions' },
        { name: 'Docs' },
    ],
    paths: {
        '/api/v1/campaigns': {
            post: {
                tags: ['Campaigns'],
                summary: 'Create a campaign',
                description:
                    'Creates a campaign for the authenticated user. Rate limited to 5 creations per hour per user/IP.',
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/CreateCampaignRequest' },
                            example: {
                                campaign_ref: 'ABC12',
                                target_amount: '1000000',
                                title: 'Clean Water',
                                donation_token: '0x1234567890abcdef',
                            },
                        },
                    },
                },
                responses: {
                    '201': successResponse(
                        'Campaign created',
                        { $ref: '#/components/schemas/CampaignCreated' },
                        {
                            campaign_id: 'campaign-1',
                            campaign_ref: 'ABC12',
                            title: 'Clean Water',
                            target_amount: '1000000',
                            donation_token: '0x1234567890abcdef',
                            transaction_hash: '0xabc123',
                            created_at: '2026-12-18T00:00:00.000Z',
                        }
                    ),
                    '400': errorResponse('Validation error or insufficient balance', 'VALIDATION_ERROR', 'campaign_ref must be exactly 5 characters long'),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '409': errorResponse('campaign_ref already exists', 'DUPLICATE_CAMPAIGN_REF', 'campaign_ref already exists'),
                    '429': errorResponse('Too many campaigns created', 'RATE_LIMITED', 'Too many campaigns created. Try again later.'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Internal server error'),
                },
            },
        },
        '/api/v1/donations': {
            post: {
                tags: ['Donations'],
                summary: 'Create a donation',
                security: bearerAuth,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/CreateDonationRequest' },
                            example: {
                                campaignId: 'campaign-1',
                                donorAddress: '0x1234567890abcdef1234567890abcdef12345678',
                                tokenAddress: '0x1234567890abcdef1234567890abcdef12345678',
                                tokenSymbol: 'USDC',
                                tokenDecimals: 6,
                                amount: '25.50',
                            },
                        },
                    },
                },
                responses: {
                    '201': successResponse('Donation created', { $ref: '#/components/schemas/Donation' }, donationExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'amount must be a valid decimal string'),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to create donation'),
                },
            },
            get: {
                tags: ['Donations'],
                summary: 'List donations (admin)',
                security: bearerAuth,
                parameters: [
                    ...donationListQueryParameters,
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donor_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '403': errorResponse('Admin access required', 'FORBIDDEN', 'Forbidden.'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to list donations'),
                },
            },
        },
        '/api/v1/donations/stats': {
            get: {
                tags: ['Donations'],
                summary: 'Donation statistics (admin)',
                security: bearerAuth,
                parameters: [
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Donation statistics', { $ref: '#/components/schemas/DonationStats' }, {
                        totalAmount: '1000.00',
                        totalUsdAmount: '1000.00',
                        totalDonations: 42,
                        uniqueDonors: 30,
                        averageAmount: '23.81',
                        averageUsdAmount: '23.81',
                    }),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '403': errorResponse('Admin access required', 'FORBIDDEN', 'Forbidden.'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get donation stats'),
                },
            },
        },
        '/api/v1/donations/campaigns/{campaignId}': {
            get: {
                tags: ['Donations'],
                summary: 'List donations for a campaign',
                parameters: [
                    { name: 'campaignId', in: 'path', required: true, schema: { type: 'string' } },
                    ...donationListQueryParameters,
                    { name: 'donor_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'Invalid query'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get campaign donations'),
                },
            },
        },
        '/api/v1/donations/users/me': {
            get: {
                tags: ['Donations'],
                summary: 'List my donations',
                security: bearerAuth,
                parameters: [
                    ...donationListQueryParameters,
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get your donations'),
                },
            },
        },
        '/api/v1/donations/users/{userId}': {
            get: {
                tags: ['Donations'],
                summary: 'List donations for a user',
                security: bearerAuth,
                parameters: [
                    { name: 'userId', in: 'path', required: true, schema: { type: 'string' } },
                    ...donationListQueryParameters,
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get user donations'),
                },
            },
        },
        '/api/v1/donations/{id}': {
            get: {
                tags: ['Donations'],
                summary: 'Get a donation by id',
                security: bearerAuth,
                parameters: [
                    {
                        name: 'id',
                        in: 'path',
                        required: true,
                        schema: { type: 'string', format: 'uuid' },
                    },
                ],
                responses: {
                    '200': successResponse('Donation', { $ref: '#/components/schemas/Donation' }, donationExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'id must be a valid UUID'),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '404': errorResponse('Donation not found', 'NOT_FOUND', 'Donation not found'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get donation'),
                },
            },
        },
        '/api/v1/campaigns/{campaignId}/donations': {
            get: {
                tags: ['Donations'],
                summary: 'List donations for a campaign (alias)',
                parameters: [
                    { name: 'campaignId', in: 'path', required: true, schema: { type: 'string' } },
                    ...donationListQueryParameters,
                    { name: 'donor_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'Invalid query'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get campaign donations'),
                },
            },
        },
        '/api/v1/users/me/donations': {
            get: {
                tags: ['Donations'],
                summary: 'List my donations (alias)',
                security: bearerAuth,
                parameters: [
                    ...donationListQueryParameters,
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get your donations'),
                },
            },
        },
        '/api/v1/users/{userId}/donations': {
            get: {
                tags: ['Donations'],
                summary: 'List donations for a user (self or admin)',
                security: bearerAuth,
                parameters: [
                    { name: 'userId', in: 'path', required: true, schema: { type: 'string' } },
                    ...donationListQueryParameters,
                    { name: 'campaign_id', in: 'query', schema: { type: 'string' } },
                    { name: 'donation_token', in: 'query', schema: { type: 'string' } },
                ],
                responses: {
                    '200': successResponse('Paginated donations', { $ref: '#/components/schemas/PaginatedDonations' }, paginatedDonationsExample),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '403': errorResponse('Forbidden', 'FORBIDDEN', 'Forbidden.'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Failed to get user donations'),
                },
            },
        },
        '/api/v1/wallets': {
            get: {
                tags: ['Wallets'],
                summary: 'List all wallets (admin)',
                security: bearerAuth,
                responses: {
                    '200': successResponse(
                        'Wallets',
                        { type: 'array', items: { $ref: '#/components/schemas/Wallet' } },
                        [
                            {
                                id: 'wallet-1',
                                address: '0x1234567890abcdef1234567890abcdef12345678',
                                network: 'mainnet',
                                chainId: '1',
                                chainName: 'Ethereum',
                                balance: '0',
                                createdAt: '2026-12-18T00:00:00.000Z',
                                updatedAt: '2026-12-18T00:00:00.000Z',
                            },
                        ]
                    ),
                    '401': errorResponse('Authentication required', 'AUTH_REQUIRED', 'Authentication required'),
                    '403': errorResponse('Admin access required', 'FORBIDDEN', 'Forbidden.'),
                    '500': errorResponse('Internal server error', 'WALLET_LIST_FAILED', 'Failed to retrieve wallets'),
                },
            },
        },
        '/v1/distributions': {
            get: {
                tags: ['Distributions'],
                summary: 'List distributions',
                description: 'Mounted under /v1 (not /api/v1) in the current server.',
                responses: {
                    '200': successResponse(
                        'Distributions',
                        { type: 'array', items: { $ref: '#/components/schemas/Distribution' } },
                        [distributionExample]
                    ),
                    '503': errorResponse('Database not initialized', 'DB_NOT_READY', 'Database not initialized'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Internal server error'),
                },
            },
            post: {
                tags: ['Distributions'],
                summary: 'Create a distribution',
                description: 'Mounted under /v1 (not /api/v1) in the current server.',
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/CreateDistributionRequest' },
                            example: {
                                userAddress: '0x1234567890abcdef1234567890abcdef12345678',
                                tokenAddress: '0x1234567890abcdef1234567890abcdef12345678',
                                tokenSymbol: 'USDC',
                                tokenDecimals: 6,
                                totalAmount: '1000.00',
                                feeAmount: '10.00',
                                totalRecipients: 50,
                                distributionType: 'airdrop',
                            },
                        },
                    },
                },
                responses: {
                    '201': successResponse('Distribution created', { $ref: '#/components/schemas/Distribution' }, distributionExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'totalAmount must be a valid decimal string'),
                    '503': errorResponse('Database not initialized', 'DB_NOT_READY', 'Database not initialized'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Internal server error'),
                },
            },
        },
        '/v1/distributions/{id}': {
            patch: {
                tags: ['Distributions'],
                summary: 'Update a distribution',
                description: 'Mounted under /v1 (not /api/v1) in the current server.',
                parameters: [
                    {
                        name: 'id',
                        in: 'path',
                        required: true,
                        schema: { type: 'string', format: 'uuid' },
                    },
                ],
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: { $ref: '#/components/schemas/UpdateDistributionRequest' },
                            example: { status: 'processing' },
                        },
                    },
                },
                responses: {
                    '200': successResponse('Distribution updated', { $ref: '#/components/schemas/Distribution' }, distributionExample),
                    '400': errorResponse('Validation error', 'VALIDATION_ERROR', 'id must be a valid UUID'),
                    '404': errorResponse('Distribution not found', 'DISTRIBUTION_NOT_FOUND', 'Distribution not found'),
                    '503': errorResponse('Database not initialized', 'DB_NOT_READY', 'Database not initialized'),
                    '500': errorResponse('Internal server error', 'INTERNAL_ERROR', 'Internal server error'),
                },
            },
        },
        '/api/v1/docs': {
            get: {
                tags: ['Docs'],
                summary: 'Interactive API documentation UI',
                responses: {
                    '200': {
                        description: 'HTML docs UI',
                        content: { 'text/html': { schema: { type: 'string' } } },
                    },
                    '404': errorResponse('Docs disabled', 'NOT_FOUND', 'API docs are disabled'),
                },
            },
        },
        '/api/v1/docs/openapi.json': {
            get: {
                tags: ['Docs'],
                summary: 'OpenAPI 3.1 specification (JSON)',
                responses: {
                    '200': {
                        description: 'OpenAPI document',
                        content: {
                            'application/json': {
                                schema: { type: 'object', additionalProperties: true },
                            },
                        },
                    },
                    '404': errorResponse('Docs disabled', 'NOT_FOUND', 'API docs are disabled'),
                },
            },
        },
    },
    components: {
        securitySchemes: {
            bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'JWT',
                description: 'JWT access token: Authorization: Bearer <token>',
            },
        },
        schemas: {
            ErrorResponse: {
                type: 'object',
                required: ['success', 'error'],
                properties: {
                    success: { type: 'boolean', const: false },
                    error: {
                        type: 'object',
                        required: ['code', 'message'],
                        properties: {
                            code: { type: 'string', example: 'VALIDATION_ERROR' },
                            message: { type: 'string' },
                            details: { type: 'object', additionalProperties: true },
                        },
                    },
                },
            },
            Network: {
                type: 'string',
                enum: ['mainnet', 'testnet', 'polygon', 'bsc', 'arbitrum', 'optimism'],
            },
            DonationStatus: {
                type: 'string',
                enum: ['pending', 'confirmed', 'failed', 'refunded'],
            },
            DistributionType: {
                type: 'string',
                enum: ['bulk_transfer', 'airdrop', 'payment', 'reward'],
            },
            DistributionStatus: {
                type: 'string',
                enum: ['pending', 'processing', 'completed', 'failed', 'cancelled'],
            },
            DecimalString: {
                type: 'string',
                pattern: '^\\d+(\\.\\d+)?$',
                description: 'Non-negative decimal as a string (decimal(65,30) for donations)',
                example: '25.50',
            },
            EthereumAddress: {
                type: 'string',
                pattern: '^0x[a-fA-F0-9]{40}$',
                example: '0x1234567890abcdef1234567890abcdef12345678',
            },
            CreateCampaignRequest: {
                type: 'object',
                required: ['campaign_ref', 'target_amount', 'donation_token'],
                properties: {
                    campaign_ref: { type: 'string', minLength: 5, maxLength: 5 },
                    target_amount: {
                        type: 'string',
                        pattern: '^\\d+$',
                        description: 'Positive u256 integer string',
                    },
                    title: { type: 'string', maxLength: 255 },
                    donation_token: {
                        type: 'string',
                        pattern: '^0x[0-9a-fA-F]{1,64}$',
                        description: 'Starknet contract address (< 2^251)',
                    },
                },
            },
            CampaignCreated: {
                type: 'object',
                properties: {
                    campaign_id: { type: 'string' },
                    campaign_ref: { type: 'string' },
                    title: { type: ['string', 'null'] },
                    target_amount: { type: 'string' },
                    donation_token: { type: 'string' },
                    transaction_hash: { type: ['string', 'null'] },
                    created_at: { type: 'string', format: 'date-time' },
                },
            },
            CreateDonationRequest: {
                type: 'object',
                required: [
                    'campaignId',
                    'donorAddress',
                    'tokenAddress',
                    'tokenSymbol',
                    'tokenDecimals',
                    'amount',
                ],
                properties: {
                    campaignId: { type: 'string', minLength: 1 },
                    campaignRef: { type: ['string', 'null'] },
                    campaignTitle: { type: ['string', 'null'], maxLength: 255 },
                    donorId: { type: ['string', 'null'] },
                    donorAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    donorName: { type: ['string', 'null'], maxLength: 255 },
                    tokenAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    tokenSymbol: { type: 'string', minLength: 1, maxLength: 20 },
                    tokenDecimals: { type: 'integer', minimum: 0, maximum: 30 },
                    amount: { $ref: '#/components/schemas/DecimalString' },
                    usdAmount: { $ref: '#/components/schemas/DecimalString' },
                    gasFee: { $ref: '#/components/schemas/DecimalString' },
                    transactionHash: {
                        type: ['string', 'null'],
                        pattern: '^0x([A-Fa-f0-9]{1,64})$',
                    },
                    blockNumber: { type: ['string', 'null'], pattern: '^\\d+$' },
                    blockTimestamp: { type: ['string', 'null'], format: 'date-time' },
                    network: { $ref: '#/components/schemas/Network' },
                    isAnonymous: { type: 'boolean' },
                    message: { type: ['string', 'null'], maxLength: 1000 },
                },
            },
            Donation: {
                type: 'object',
                properties: {
                    id: { type: 'string', format: 'uuid' },
                    campaignId: { type: 'string' },
                    campaignRef: { type: ['string', 'null'] },
                    campaignTitle: { type: ['string', 'null'] },
                    donorId: { type: ['string', 'null'] },
                    donorAddress: { type: 'string' },
                    donorName: { type: ['string', 'null'] },
                    transactionHash: { type: ['string', 'null'] },
                    blockNumber: { type: ['string', 'null'] },
                    blockTimestamp: { type: ['string', 'null'], format: 'date-time' },
                    gasFee: { type: 'string' },
                    amount: { type: 'string' },
                    usdAmount: { type: 'string' },
                    tokenAddress: { type: 'string' },
                    tokenSymbol: { type: 'string' },
                    tokenDecimals: { type: 'integer' },
                    status: { $ref: '#/components/schemas/DonationStatus' },
                    confirmedAt: { type: ['string', 'null'], format: 'date-time' },
                    isAnonymous: { type: 'boolean' },
                    message: { type: ['string', 'null'] },
                    network: { $ref: '#/components/schemas/Network' },
                    createdAt: { type: 'string', format: 'date-time' },
                    updatedAt: { type: 'string', format: 'date-time' },
                },
            },
            PaginatedDonations: {
                type: 'object',
                required: ['data', 'meta'],
                properties: {
                    data: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/Donation' },
                    },
                    meta: {
                        type: 'object',
                        properties: {
                            page: { type: 'integer' },
                            limit: { type: 'integer' },
                            totalRows: { type: 'integer' },
                            totalPages: { type: 'integer' },
                        },
                    },
                },
            },
            DonationStats: {
                type: 'object',
                properties: {
                    totalAmount: { type: 'string' },
                    totalUsdAmount: { type: 'string' },
                    totalDonations: { type: 'integer' },
                    uniqueDonors: { type: 'integer' },
                    averageAmount: { type: 'string' },
                    averageUsdAmount: { type: 'string' },
                },
            },
            Wallet: {
                type: 'object',
                properties: {
                    id: { type: 'string' },
                    address: { type: 'string' },
                    network: { $ref: '#/components/schemas/Network' },
                    chainId: { type: 'string' },
                    chainName: { type: 'string' },
                    balance: { type: 'string' },
                    createdAt: { type: 'string', format: 'date-time' },
                    updatedAt: { type: 'string', format: 'date-time' },
                },
            },
            CreateDistributionRequest: {
                type: 'object',
                required: [
                    'userAddress',
                    'tokenAddress',
                    'tokenSymbol',
                    'tokenDecimals',
                    'totalAmount',
                    'feeAmount',
                    'totalRecipients',
                    'distributionType',
                ],
                properties: {
                    userAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    tokenAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    tokenSymbol: { type: 'string', minLength: 1, maxLength: 20 },
                    tokenDecimals: { type: 'integer', minimum: 0, maximum: 30 },
                    totalAmount: { $ref: '#/components/schemas/DecimalString' },
                    feeAmount: { $ref: '#/components/schemas/DecimalString' },
                    totalRecipients: { type: 'integer', minimum: 1 },
                    distributionType: { $ref: '#/components/schemas/DistributionType' },
                    usdRate: { $ref: '#/components/schemas/DecimalString' },
                    chainName: { type: 'string', maxLength: 50 },
                    network: { $ref: '#/components/schemas/Network' },
                    metadata: { type: ['object', 'null'], additionalProperties: true },
                },
            },
            UpdateDistributionRequest: {
                type: 'object',
                description: 'All create fields optional, plus status.',
                properties: {
                    userAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    tokenAddress: { $ref: '#/components/schemas/EthereumAddress' },
                    tokenSymbol: { type: 'string', minLength: 1, maxLength: 20 },
                    tokenDecimals: { type: 'integer', minimum: 0, maximum: 30 },
                    totalAmount: { $ref: '#/components/schemas/DecimalString' },
                    feeAmount: { $ref: '#/components/schemas/DecimalString' },
                    totalRecipients: { type: 'integer', minimum: 1 },
                    distributionType: { $ref: '#/components/schemas/DistributionType' },
                    usdRate: { $ref: '#/components/schemas/DecimalString' },
                    chainName: { type: 'string', maxLength: 50 },
                    network: { $ref: '#/components/schemas/Network' },
                    metadata: { type: ['object', 'null'], additionalProperties: true },
                    status: { $ref: '#/components/schemas/DistributionStatus' },
                },
            },
            Distribution: {
                type: 'object',
                properties: {
                    id: { type: 'string', format: 'uuid' },
                    userAddress: { type: 'string' },
                    transactionHash: { type: ['string', 'null'] },
                    tokenAddress: { type: 'string' },
                    tokenSymbol: { type: 'string' },
                    tokenDecimals: { type: 'integer' },
                    totalAmount: { type: 'string' },
                    feeAmount: { type: 'string' },
                    usdRate: { type: 'string' },
                    totalUsdAmount: { type: 'string' },
                    totalRecipients: { type: 'integer' },
                    distributionType: { $ref: '#/components/schemas/DistributionType' },
                    chainName: { type: 'string' },
                    status: { type: 'string' },
                    blockNumber: { type: ['integer', 'null'] },
                    blockTimestamp: { type: ['string', 'null'], format: 'date-time' },
                    network: { $ref: '#/components/schemas/Network' },
                    createdAt: { type: 'string', format: 'date-time' },
                    metadata: { type: ['object', 'null'], additionalProperties: true },
                },
            },
        },
    },
} as const;

export default openApiSpec;
